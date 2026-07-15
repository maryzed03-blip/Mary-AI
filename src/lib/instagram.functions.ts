import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { getUserApiKey } from "./ai-keys.functions";
import { chunkText, embedAndStoreChunks } from "./ingest";
import { fetchHtml, downloadBinary, decodeHtmlEntities } from "./media-fetch";
import { transcribeMediaBuffer } from "./whisper";
import { EMBEDDING_PRICE_PER_1M } from "./pricing";

function toEmbedUrl(url: string): string {
  const clean = url.trim().split("?")[0].replace(/\/$/, "");
  return `${clean}/embed/`;
}

function extractMeta(html: string, property: string): string | null {
  const re = new RegExp(`<meta property="${property}" content="([^"]*)"`);
  const m = html.match(re);
  return m ? decodeHtmlEntities(m[1]) : null;
}

// Instagram requires login for almost everything now. This works, when it
// works, only for posts/reels the account has left visible on the no-login
// "/embed/" page. There is no reliable free way around this — a proper
// integration would use Meta's Graph API with an authenticated app.
function extractInstagramData(html: string): { caption: string; videoUrl: string | null } {
  const videoUrl = extractMeta(html, "og:video");
  const caption = extractMeta(html, "og:description") ?? extractMeta(html, "og:title") ?? "";
  if (!videoUrl && !caption) {
    throw new Error(
      "Δεν βρέθηκε προσβάσιμο περιεχόμενο. Το Instagram συχνά απαιτεί σύνδεση λογαριασμού για scraping — δοκίμασε δημόσιο λογαριασμό, ή πρόσθεσε το κείμενο χειροκίνητα ως σημείωση.",
    );
  }
  return { caption, videoUrl };
}

export const addInstagramCard = createServerFn({ method: "POST" })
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
    if (!openaiKey) throw new Error("Χρειάζεται OpenAI API key στα Settings.");

    const embedUrl = toEmbedUrl(data.url);
    const { html, finalUrl } = await fetchHtml(embedUrl);
    const { caption, videoUrl } = extractInstagramData(html);
    const title = caption ? `Instagram: ${caption.slice(0, 60)}` : "Instagram post";

    const { data: card, error: cErr } = await supabase
      .from("cards")
      .insert({
        board_id: data.boardId,
        user_id: context.userId,
        kind: "instagram",
        title,
        content: "Επεξεργασία σε εξέλιξη…",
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
        source_type: "instagram",
        source_url: data.url.trim(),
        filename: title,
        status: "processing",
      })
      .select("id")
      .single();
    if (dErr) throw new Error(dErr.message);

    try {
      let transcript = "";
      let noVideoNote = "";
      if (videoUrl) {
        try {
          const videoBuf = await downloadBinary(videoUrl, finalUrl);
          transcript = await transcribeMediaBuffer(openaiKey, videoBuf, "instagram.mp4");
        } catch (e: any) {
          // Video existed but couldn't be downloaded/transcribed — still keep the caption.
          noVideoNote = `(Δεν έγινε μεταγραφή βίντεο: ${String(e?.message ?? e)})`;
        }
      } else {
        noVideoNote = "(Δεν βρέθηκε βίντεο — αποθηκεύτηκε μόνο η λεζάντα.)";
      }

      const fullText = [caption ? `Λεζάντα: ${caption}` : "", transcript, noVideoNote]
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
        .update({
          content: transcript
            ? `${chunkCount} chunks • λεζάντα + μεταγραφή βίντεο`
            : `${chunkCount} chunks • μόνο λεζάντα`,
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
