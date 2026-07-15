import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { getUserApiKey } from "./ai-keys.functions";
import { chunkText, embedAndStoreChunks } from "./ingest";
import { EMBEDDING_PRICE_PER_1M } from "./pricing";

function extractVideoId(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (u.hostname.includes("youtu.be")) {
      return u.pathname.slice(1) || null;
    }
    if (u.hostname.includes("youtube.com")) {
      if (u.pathname === "/watch") return u.searchParams.get("v");
      if (u.pathname.startsWith("/shorts/")) return u.pathname.split("/")[2] ?? null;
      if (u.pathname.startsWith("/live/")) return u.pathname.split("/")[2] ?? null;
      if (u.pathname.startsWith("/embed/")) return u.pathname.split("/")[2] ?? null;
    }
    return null;
  } catch {
    // Not a full URL — maybe they pasted the bare ID
    if (/^[A-Za-z0-9_-]{11}$/.test(url.trim())) return url.trim();
    return null;
  }
}

async function fetchTitle(videoId: string): Promise<string> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
    );
    if (!res.ok) return `YouTube: ${videoId}`;
    const json = (await res.json()) as { title?: string };
    return json.title ?? `YouTube: ${videoId}`;
  } catch {
    return `YouTube: ${videoId}`;
  }
}

// Fetches the auto-generated/creator captions for a video via YouTube's public
// timedtext endpoint (no API key, no audio download / Whisper needed).
async function fetchTranscript(videoId: string): Promise<string> {
  const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
    headers: { "Accept-Language": "en-US,en;q=0.9" },
  });
  if (!watchRes.ok) throw new Error("Δεν ήταν δυνατή η πρόσβαση στο βίντεο.");
  const html = await watchRes.text();

  const match = html.match(/"captionTracks":(\[.*?\])/);
  if (!match) {
    throw new Error("Δεν βρέθηκαν υπότιτλοι/μεταγραφή για αυτό το βίντεο.");
  }

  type Track = { baseUrl: string; languageCode: string; kind?: string };
  let tracks: Track[];
  try {
    tracks = JSON.parse(match[1].replace(/\\u0026/g, "&"));
  } catch {
    throw new Error("Αποτυχία ανάλυσης λίστας υποτίτλων.");
  }
  if (!tracks.length) throw new Error("Δεν βρέθηκαν υπότιτλοι/μεταγραφή για αυτό το βίντεο.");

  const track =
    tracks.find((t) => t.languageCode?.startsWith("en") && t.kind !== "asr") ??
    tracks.find((t) => t.languageCode?.startsWith("en")) ??
    tracks[0];

  const capRes = await fetch(track.baseUrl);
  if (!capRes.ok) throw new Error("Αποτυχία λήψης μεταγραφής.");
  const xml = await capRes.text();

  const pieces: string[] = [];
  const re = /<text[^>]*>([\s\S]*?)<\/text>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const decoded = m[1]
      .replace(/&amp;/g, "&")
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
    pieces.push(decoded);
  }
  const text = pieces.join(" ").replace(/\s+/g, " ").trim();
  if (!text) throw new Error("Η μεταγραφή ήταν κενή.");
  return text;
}

export const addYoutubeCard = createServerFn({ method: "POST" })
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

    const videoId = extractVideoId(data.url);
    if (!videoId) throw new Error("Μη έγκυρο YouTube link.");

    const openaiKey = await getUserApiKey(supabase, "openai");
    if (!openaiKey) {
      throw new Error("Χρειάζεται OpenAI API key στα Settings για το indexing του βίντεο.");
    }

    const title = await fetchTitle(videoId);

    // 1. Create card immediately so the user sees it on the board while we process.
    const { data: card, error: cErr } = await supabase
      .from("cards")
      .insert({
        board_id: data.boardId,
        user_id: context.userId,
        kind: "youtube",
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

    // 2. Document row (no uploaded file — source is a URL).
    const { data: doc, error: dErr } = await supabase
      .from("documents")
      .insert({
        card_id: card.id,
        user_id: context.userId,
        source_type: "youtube",
        source_url: `https://www.youtube.com/watch?v=${videoId}`,
        filename: title,
        status: "processing",
      })
      .select("id")
      .single();
    if (dErr) throw new Error(dErr.message);

    try {
      // 3. Transcript
      const text = await fetchTranscript(videoId);
      const chunks = chunkText(text);
      if (chunks.length === 0) throw new Error("Δεν εξήχθη κείμενο από τη μεταγραφή.");

      // 4. Embed + store
      const { chunkCount, totalTokens } = await embedAndStoreChunks(supabase, openaiKey, {
        documentId: doc.id,
        cardId: card.id,
        userId: context.userId,
        chunks,
      });

      // 5. Mark ready
      await supabase
        .from("documents")
        .update({ status: "ready", chunk_count: chunkCount })
        .eq("id", doc.id);
      await supabase
        .from("cards")
        .update({
          content: `${chunkCount} chunks • ${Math.ceil(text.length / 1000)}k chars μεταγραφή`,
        })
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

      return { card: { ...card, content: `${chunkCount} chunks` }, chunkCount };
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
