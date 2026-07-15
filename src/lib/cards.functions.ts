import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { getUserApiKey } from "./ai-keys.functions";
import { EMBEDDING_DIMS, EMBEDDING_PRICE_PER_1M } from "./pricing";
import { chunkText, embedAndStoreChunks } from "./ingest";

// Position/size updates
export const updateCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        x: z.number().optional(),
        y: z.number().optional(),
        w: z.number().optional(),
        h: z.number().optional(),
        title: z.string().max(200).optional(),
        content: z.string().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { id, ...patch } = data;
    const { error } = await (context.supabase as any).from("cards").update(patch).eq("id", id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as any).from("cards").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const createNoteCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        boardId: z.string().uuid(),
        x: z.number().default(80),
        y: z.number().default(80),
        title: z.string().max(200).default("Note"),
        content: z.string().default(""),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: row, error } = await (context.supabase as any)
      .from("cards")
      .insert({
        board_id: data.boardId,
        user_id: context.userId,
        kind: "note",
        title: data.title,
        content: data.content,
        x: data.x,
        y: data.y,
        w: 320,
        h: 220,
      })
      .select("id, kind, title, content, x, y, w, h")
      .single();
    if (error) throw new Error(error.message);
    return row;
  });

async function parsePdf(buf: ArrayBuffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return Array.isArray(text) ? text.join("\n") : text;
}

async function parseDocx(buf: ArrayBuffer): Promise<string> {
  const mammoth = (await import("mammoth")).default ?? (await import("mammoth"));
  const result = await (mammoth as any).extractRawText({ buffer: Buffer.from(buf) });
  return result.value as string;
}

// Upload a file (base64), parse, chunk, embed, store.
export const uploadDocumentCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        boardId: z.string().uuid(),
        filename: z.string().min(1).max(255),
        mime: z.string().min(1),
        base64: z.string().min(1),
        x: z.number().default(120),
        y: z.number().default(120),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    const openaiKey = await getUserApiKey(supabase, "openai");
    if (!openaiKey) {
      throw new Error("Χρειάζεται OpenAI API key στα Settings για το indexing του αρχείου.");
    }

    const isPdf = data.mime.includes("pdf") || data.filename.toLowerCase().endsWith(".pdf");
    const isDocx = data.filename.toLowerCase().endsWith(".docx");
    if (!isPdf && !isDocx) throw new Error("Υποστηρίζονται μόνο PDF και DOCX.");

    const bytes = Buffer.from(data.base64, "base64");

    // 1. Create card
    const { data: card, error: cErr } = await supabase
      .from("cards")
      .insert({
        board_id: data.boardId,
        user_id: context.userId,
        kind: isPdf ? "pdf" : "docx",
        title: data.filename,
        content: null,
        x: data.x,
        y: data.y,
        w: 320,
        h: 200,
      })
      .select("id, kind, title, content, x, y, w, h")
      .single();
    if (cErr) throw new Error(cErr.message);

    // 2. Upload file to storage
    const storagePath = `${context.userId}/${card.id}/${data.filename}`;
    const { error: uErr } = await supabase.storage
      .from("documents")
      .upload(storagePath, bytes, { contentType: data.mime, upsert: true });
    if (uErr) throw new Error(uErr.message);

    // 3. Insert document row
    const { data: doc, error: dErr } = await supabase
      .from("documents")
      .insert({
        card_id: card.id,
        user_id: context.userId,
        storage_path: storagePath,
        mime: data.mime,
        filename: data.filename,
        status: "processing",
      })
      .select("id")
      .single();
    if (dErr) throw new Error(dErr.message);

    try {
      // 4. Parse
      const text = isPdf
        ? await parsePdf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
        : await parseDocx(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          );

      const chunks = chunkText(text);
      if (chunks.length === 0) throw new Error("Δεν εξήχθη κείμενο από το αρχείο.");

      // 5-6. Embed via OpenAI (batch) + insert chunks
      const { chunkCount, totalTokens } = await embedAndStoreChunks(supabase, openaiKey, {
        documentId: doc.id,
        cardId: card.id,
        userId: context.userId,
        chunks,
      });

      // 7. Update doc + card
      await supabase
        .from("documents")
        .update({ status: "ready", chunk_count: chunkCount })
        .eq("id", doc.id);
      await supabase
        .from("cards")
        .update({ content: `${chunkCount} chunks • ${Math.ceil(text.length / 1000)}k chars` })
        .eq("id", card.id);

      // Track usage
      const cost = (totalTokens / 1_000_000) * EMBEDDING_PRICE_PER_1M;
      await supabase.from("usage_events").insert({
        user_id: context.userId,
        board_id: data.boardId,
        provider: "openai",
        model: "text-embedding-3-small",
        kind: "embedding",
        prompt_tokens: 0,
        completion_tokens: 0,
        embedding_tokens: totalTokens,
        cost_usd: cost,
      });

      return { card, chunkCount, dims: EMBEDDING_DIMS };
    } catch (err: any) {
      await supabase
        .from("documents")
        .update({ status: "failed", error: String(err?.message ?? err) })
        .eq("id", doc.id);
      throw err;
    }
  });
