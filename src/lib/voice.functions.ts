import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { getUserApiKey } from "./ai-keys.functions";
import { chunkText, embedAndStoreChunks } from "./ingest";
import { MAX_MEDIA_BYTES } from "./media-fetch";
import { transcribeMediaBuffer } from "./whisper";
import { EMBEDDING_PRICE_PER_1M } from "./pricing";

export const uploadVoiceCard = createServerFn({ method: "POST" })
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
    if (!openaiKey) throw new Error("Χρειάζεται OpenAI API key στα Settings για τη μεταγραφή.");

    const bytes = Buffer.from(data.base64, "base64");
    if (bytes.byteLength > MAX_MEDIA_BYTES) {
      throw new Error("Το αρχείο ήχου είναι πολύ μεγάλο (όριο ~25MB).");
    }

    const { data: card, error: cErr } = await supabase
      .from("cards")
      .insert({
        board_id: data.boardId,
        user_id: context.userId,
        kind: "voice",
        title: data.filename,
        content: "Μεταγραφή σε εξέλιξη…",
        x: data.x,
        y: data.y,
        w: 320,
        h: 200,
      })
      .select("id, kind, title, content, x, y, w, h")
      .single();
    if (cErr) throw new Error(cErr.message);

    const storagePath = `${context.userId}/${card.id}/${data.filename}`;
    const { error: uErr } = await supabase.storage
      .from("documents")
      .upload(storagePath, bytes, { contentType: data.mime, upsert: true });
    if (uErr) throw new Error(uErr.message);

    const { data: doc, error: dErr } = await supabase
      .from("documents")
      .insert({
        card_id: card.id,
        user_id: context.userId,
        source_type: "file",
        storage_path: storagePath,
        mime: data.mime,
        filename: data.filename,
        status: "processing",
      })
      .select("id")
      .single();
    if (dErr) throw new Error(dErr.message);

    try {
      const transcript = await transcribeMediaBuffer(openaiKey, bytes, data.filename);
      const chunks = chunkText(transcript);
      if (chunks.length === 0) throw new Error("Η μεταγραφή ήταν κενή.");

      const { chunkCount, totalTokens } = await embedAndStoreChunks(supabase, openaiKey, {
        documentId: doc.id,
        cardId: card.id,
        userId: context.userId,
        chunks,
      });

      await supabase
        .from("documents")
        .update({ status: "ready", chunk_count: chunkCount })
        .eq("id", doc.id);
      await supabase
        .from("cards")
        .update({
          content: `${chunkCount} chunks • ${Math.ceil(transcript.length / 1000)}k chars μεταγραφή`,
        })
        .eq("id", card.id);

      const cost = (totalTokens / 1_000_000) * EMBEDDING_PRICE_PER_1M;
      await supabase.from("usage_events").insert({
        user_id: context.userId,
        board_id: data.boardId,
        provider: "openai",
        model: "whisper-1",
        kind: "embedding",
        prompt_tokens: 0,
        completion_tokens: 0,
        embedding_tokens: totalTokens,
        cost_usd: cost,
      });

      return { card, chunkCount };
    } catch (err: any) {
      await supabase
        .from("documents")
        .update({ status: "failed", error: String(err?.message ?? err) })
        .eq("id", doc.id);
      await supabase
        .from("cards")
        .update({ content: `Αποτυχία: ${String(err?.message ?? err)}` })
        .eq("id", card.id);
      throw err;
    }
  });
