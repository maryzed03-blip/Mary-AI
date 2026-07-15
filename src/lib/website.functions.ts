import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { getUserApiKey } from "./ai-keys.functions";
import { chunkText, embedAndStoreChunks } from "./ingest";
import { EMBEDDING_PRICE_PER_1M } from "./pricing";

async function extractArticle(url: string): Promise<{ title: string; text: string }> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; InsightCanvasBot/1.0; +https://example.com/bot)",
      Accept: "text/html",
    },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`Αποτυχία ανάκτησης σελίδας (HTTP ${res.status}).`);
  const html = await res.text();

  const { parseHTML } = await import("linkedom");
  const { Readability } = await import("@mozilla/readability");
  const { document } = parseHTML(html);
  // Readability expects a `baseURI`/`documentURI` to resolve relative links.
  Object.defineProperty(document, "documentURI", { value: url, configurable: true });
  Object.defineProperty(document, "baseURI", { value: url, configurable: true });
  const reader = new Readability(document as any);
  const article = reader.parse();
  if (!article?.textContent?.trim()) {
    throw new Error(
      "Δεν ήταν δυνατή η εξαγωγή κειμένου από τη σελίδα (μπορεί να χρειάζεται JavaScript).",
    );
  }
  return { title: article.title || url, text: article.textContent };
}

export const addWebsiteCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        boardId: z.string().uuid(),
        url: z.string().url().max(2000),
        x: z.number().default(120),
        y: z.number().default(120),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    const openaiKey = await getUserApiKey(supabase, "openai");
    if (!openaiKey) throw new Error("Χρειάζεται OpenAI API key στα Settings.");

    const { title, text } = await extractArticle(data.url);

    const { data: card, error: cErr } = await supabase
      .from("cards")
      .insert({
        board_id: data.boardId,
        user_id: context.userId,
        kind: "website",
        title,
        content: "Ευρετηρίαση σε εξέλιξη…",
        x: data.x,
        y: data.y,
        w: 320,
        h: 200,
      })
      .select("id, kind, title, content, x, y, w, h")
      .single();
    if (cErr) throw new Error(cErr.message);

    const { data: doc, error: dErr } = await supabase
      .from("documents")
      .insert({
        card_id: card.id,
        user_id: context.userId,
        source_type: "website",
        source_url: data.url,
        filename: title,
        status: "processing",
      })
      .select("id")
      .single();
    if (dErr) throw new Error(dErr.message);

    try {
      const chunks = chunkText(text);
      if (chunks.length === 0) throw new Error("Δεν υπήρχε κείμενο για ευρετηρίαση.");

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
        .update({ content: `${chunkCount} chunks • ${Math.ceil(text.length / 1000)}k chars` })
        .eq("id", card.id);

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
