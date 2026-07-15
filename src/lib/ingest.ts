import { EMBEDDING_MODEL } from "./pricing";

// Chunk text (~3200 chars, 400 overlap) — simple but effective.
export function chunkText(text: string, size = 3200, overlap = 400): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const chunks: string[] = [];
  let i = 0;
  while (i < clean.length) {
    chunks.push(clean.slice(i, i + size));
    i += size - overlap;
  }
  return chunks;
}

// Embed a list of chunks (batched) and insert them as document_chunks rows.
// Returns total embedding tokens used, for cost tracking.
export async function embedAndStoreChunks(
  supabase: any,
  openaiKey: string,
  params: { documentId: string; cardId: string; userId: string; chunks: string[] },
): Promise<{ chunkCount: number; totalTokens: number }> {
  const { documentId, cardId, userId, chunks } = params;
  if (chunks.length === 0) return { chunkCount: 0, totalTokens: 0 };

  const { default: OpenAI } = await import("openai");
  const client = new OpenAI({ apiKey: openaiKey });

  const rows: any[] = [];
  let totalTokens = 0;
  const BATCH = 96;
  for (let i = 0; i < chunks.length; i += BATCH) {
    const batch = chunks.slice(i, i + BATCH);
    const res = await client.embeddings.create({ model: EMBEDDING_MODEL, input: batch });
    totalTokens += res.usage?.total_tokens ?? 0;
    for (let j = 0; j < batch.length; j++) {
      rows.push({
        document_id: documentId,
        card_id: cardId,
        user_id: userId,
        chunk_index: i + j,
        content: batch[j],
        token_estimate: Math.ceil(batch[j].length / 4),
        embedding: `[${res.data[j].embedding.join(",")}]`,
      });
    }
  }

  const INS_BATCH = 100;
  for (let i = 0; i < rows.length; i += INS_BATCH) {
    const { error } = await supabase.from("document_chunks").insert(rows.slice(i, i + INS_BATCH));
    if (error) throw new Error(error.message);
  }

  return { chunkCount: rows.length, totalTokens };
}
