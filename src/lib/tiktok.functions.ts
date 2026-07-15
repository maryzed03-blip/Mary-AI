import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { getUserApiKey } from "./ai-keys.functions";
import { chunkText, embedAndStoreChunks } from "./ingest";
import { fetchHtml, downloadBinary } from "./media-fetch";
import { transcribeMediaBuffer } from "./whisper";
import { EMBEDDING_PRICE_PER_1M } from "./pricing";

// TikTok embeds a big JSON blob in the page with all video metadata,
// including a direct (CDN) playable URL. There's no official public API
// for this, so this is a best-effort scrape: TikTok can change the page
// structure or block server-side requests at any time.
function extractTiktokData(html: string): { caption: string; videoUrl: string; author: string } {
  const match = html.match(
    /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/,
  );
  if (!match) {
    throw new Error(
      "Δεν βρέθηκαν δεδομένα βίντεο — το TikTok πιθανώς μπλόκαρε το αίτημα ή το link είναι λάθος.",
    );
  }
  let json: any;
  try {
    json = JSON.parse(match[1]);
  } catch {
    throw new Error("Αποτυχία ανάλυσης δεδομένων TikTok.");
  }
  const itemStruct = json?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct ?? null;
  if (!itemStruct) {
    throw new Error(
      "Δεν βρέθηκε βίντεο σε αυτό το link (μπορεί να είναι ιδιωτικό ή να έχει διαγραφεί).",
    );
  }
  const videoUrl: string | undefined = itemStruct.video?.playAddr || itemStruct.video?.downloadAddr;
  if (!videoUrl) throw new Error("Δεν βρέθηκε άμεσο link βίντεο για λήψη.");
  return {
    caption: itemStruct.desc ?? "",
    videoUrl,
    author: itemStruct.author?.uniqueId ?? "tiktok",
  };
}

export const addTiktokCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        boardId: z.string().uuid(),
        url: z.string().min(1).max(500),
        x: z.number().default(120),
        y: z.number().default(120),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    const openaiKey = await getUserApiKey(supabase, "openai");
    if (!openaiKey) throw new Error("Χρειάζεται OpenAI API key στα Settings για τη μεταγραφή.");

    const { html, finalUrl } = await fetchHtml(data.url.trim());
    const { caption, videoUrl, author } = extractTiktokData(html);
    const title = caption ? `TikTok @${author}: ${caption.slice(0, 60)}` : `TikTok @${author}`;

    const { data: card, error: cErr } = await supabase
      .from("cards")
      .insert({
        board_id: data.boardId,
        user_id: context.userId,
        kind: "tiktok",
        title,
        content: "Μεταγραφή σε εξέλιξη…",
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
        source_type: "tiktok",
        source_url: finalUrl,
        filename: title,
        status: "processing",
      })
      .select("id")
      .single();
    if (dErr) throw new Error(dErr.message);

    try {
      const videoBuf = await downloadBinary(videoUrl, finalUrl);
      const transcript = await transcribeMediaBuffer(openaiKey, videoBuf, "tiktok.mp4");
      const fullText = [caption ? `Λεζάντα: ${caption}` : "", transcript]
        .filter(Boolean)
        .join("\n\n");

      const chunks = chunkText(fullText);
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
        .update({ content: `${chunkCount} chunks • μεταγραφή βίντεο` })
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
