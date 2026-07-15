import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { getUserApiKey } from "./ai-keys.functions";
import { EMBEDDING_MODEL, EMBEDDING_PRICE_PER_1M, findModel, estimateCost } from "./pricing";

const providerSchema = z.enum(["openai", "anthropic"]);

// Ask a question using selected cards as context. Non-streaming for simplicity.
export const askChat = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        boardId: z.string().uuid(),
        conversationId: z.string().uuid().nullable().optional(),
        provider: providerSchema,
        model: z.string().min(1),
        cardIds: z.array(z.string().uuid()).default([]),
        question: z.string().min(1).max(8000),
        history: z
          .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() }))
          .default([]),
        saveAsCard: z.boolean().default(false),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    const modelInfo = findModel(data.model);
    if (!modelInfo) throw new Error(`Άγνωστο μοντέλο: ${data.model}`);
    if (modelInfo.provider !== data.provider) throw new Error("Provider/model mismatch");

    const providerKey = await getUserApiKey(supabase, data.provider);
    if (!providerKey) throw new Error(`Χρειάζεται ${data.provider} API key στα Settings.`);

    // Split cards into "document" cards (need RAG) and inline cards (note/generated: use content directly)
    const { data: cards } = await supabase
      .from("cards")
      .select("id, kind, title, content")
      .in("id", data.cardIds.length ? data.cardIds : ["00000000-0000-0000-0000-000000000000"]);
    const cardsSafe = (cards ?? []) as Array<{
      id: string;
      kind: string;
      title: string;
      content: string | null;
    }>;

    const RAG_KINDS = new Set(["pdf", "docx", "youtube", "tiktok", "instagram", "website", "voice"]);
    const docCardIds = cardsSafe.filter((c) => RAG_KINDS.has(c.kind)).map((c) => c.id);
    const inlineCards = cardsSafe.filter((c) => c.kind === "note" || c.kind === "generated");

    // Retrieve relevant chunks via embeddings for doc cards
    let ragChunks: Array<{ card_id: string; content: string; similarity: number }> = [];
    let embeddingTokens = 0;
    if (docCardIds.length > 0) {
      const openaiKey = await getUserApiKey(supabase, "openai");
      if (!openaiKey) throw new Error("Χρειάζεται OpenAI API key για RAG (embeddings).");
      const { default: OpenAI } = await import("openai");
      const openai = new OpenAI({ apiKey: openaiKey });
      const qEmb = await openai.embeddings.create({ model: EMBEDDING_MODEL, input: data.question });
      embeddingTokens = qEmb.usage?.total_tokens ?? 0;
      const { data: matches, error: mErr } = await supabase.rpc("match_chunks", {
        query_embedding: `[${qEmb.data[0].embedding.join(",")}]`,
        card_ids: docCardIds,
        match_count: 8,
      });
      if (mErr) throw new Error(mErr.message);
      ragChunks = matches ?? [];
    }

    // Build context prompt
    const cardIdToTitle = new Map(cardsSafe.map((c) => [c.id, c.title]));
    const contextParts: string[] = [];
    for (const c of inlineCards) {
      if (c.content?.trim()) {
        contextParts.push(`--- Card: ${c.title} (${c.kind}) ---\n${c.content}`);
      }
    }
    for (const ch of ragChunks) {
      contextParts.push(
        `--- From: ${cardIdToTitle.get(ch.card_id) ?? "document"} ---\n${ch.content}`,
      );
    }
    const contextBlock = contextParts.length
      ? `Χρησιμοποίησε τις παρακάτω πηγές από το workspace για να απαντήσεις. Αν κάτι δεν βρίσκεται στις πηγές, πες το ρητά.\n\n${contextParts.join("\n\n")}`
      : "Δεν έχει επιλεγεί υλικό. Απάντησε από γενική γνώση.";

    const systemPrompt = `Είσαι βοηθός σε visual AI workspace. Απαντάς στα Ελληνικά εκτός αν ο χρήστης γράψει σε άλλη γλώσσα. Απάντησε καθαρά, με bullet points όταν βοηθά. Παρέθεσε πηγές αναφέροντας τον τίτλο της κάρτας.\n\n${contextBlock}`;

    // Ensure a conversation row exists
    let conversationId = data.conversationId ?? null;
    if (!conversationId) {
      const { data: conv, error: convErr } = await supabase
        .from("conversations")
        .insert({
          board_id: data.boardId,
          user_id: context.userId,
          provider: data.provider,
          model: data.model,
          system_prompt: null,
          title: data.question.slice(0, 60),
        })
        .select("id")
        .single();
      if (convErr) throw new Error(convErr.message);
      conversationId = conv.id;
    }

    // Save user message
    await supabase.from("messages").insert({
      conversation_id: conversationId,
      user_id: context.userId,
      role: "user",
      content: data.question,
      card_ids: data.cardIds,
    });

    let answer = "";
    let promptTokens = 0;
    let completionTokens = 0;

    if (data.provider === "openai") {
      const { default: OpenAI } = await import("openai");
      const client = new OpenAI({ apiKey: providerKey });
      const res = await client.chat.completions.create({
        model: data.model,
        messages: [
          { role: "system", content: systemPrompt },
          ...data.history.map((m) => ({ role: m.role, content: m.content })),
          { role: "user", content: data.question },
        ],
      });
      answer = res.choices[0]?.message?.content ?? "";
      promptTokens = res.usage?.prompt_tokens ?? 0;
      completionTokens = res.usage?.completion_tokens ?? 0;
    } else {
      const { default: Anthropic } = await import("@anthropic-ai/sdk");
      const client = new Anthropic({ apiKey: providerKey });
      const res = await client.messages.create({
        model: data.model,
        max_tokens: 4096,
        system: systemPrompt,
        messages: [
          ...data.history.map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
          })),
          { role: "user" as const, content: data.question },
        ],
      });
      answer = res.content
        .filter((c: any) => c.type === "text")
        .map((c: any) => c.text)
        .join("\n");
      promptTokens = res.usage?.input_tokens ?? 0;
      completionTokens = res.usage?.output_tokens ?? 0;
    }

    // Save assistant message
    await supabase.from("messages").insert({
      conversation_id: conversationId,
      user_id: context.userId,
      role: "assistant",
      content: answer,
      card_ids: [],
    });

    // Optionally save as a generated card on the board
    let newCardId: string | null = null;
    if (data.saveAsCard) {
      const { data: card } = await supabase
        .from("cards")
        .insert({
          board_id: data.boardId,
          user_id: context.userId,
          kind: "generated",
          title: data.question.slice(0, 60),
          content: answer,
          x: Math.random() * 400 + 100,
          y: Math.random() * 300 + 100,
          w: 400,
          h: 300,
        })
        .select("id")
        .single();
      newCardId = card?.id ?? null;
    }

    // Usage tracking
    const chatCost = estimateCost(modelInfo, promptTokens, completionTokens);
    const embCost = (embeddingTokens / 1_000_000) * EMBEDDING_PRICE_PER_1M;
    await supabase.from("usage_events").insert({
      user_id: context.userId,
      board_id: data.boardId,
      conversation_id: conversationId,
      provider: data.provider,
      model: data.model,
      kind: "chat",
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      embedding_tokens: embeddingTokens,
      cost_usd: chatCost + embCost,
    });

    return {
      answer,
      conversationId,
      promptTokens,
      completionTokens,
      embeddingTokens,
      costUsd: chatCost + embCost,
      newCardId,
      sourcesUsed: ragChunks.length + inlineCards.filter((c) => c.content?.trim()).length,
    };
  });

// List conversations on a board
export const listConversations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ boardId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await (context.supabase as any)
      .from("conversations")
      .select("id, title, provider, model, updated_at")
      .eq("board_id", data.boardId)
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return rows as Array<{
      id: string;
      title: string;
      provider: "openai" | "anthropic";
      model: string;
      updated_at: string;
    }>;
  });

export const getConversation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: msgs, error } = await (context.supabase as any)
      .from("messages")
      .select("id, role, content, created_at")
      .eq("conversation_id", data.id)
      .order("created_at");
    if (error) throw new Error(error.message);
    return msgs as Array<{
      id: string;
      role: "user" | "assistant" | "system";
      content: string;
      created_at: string;
    }>;
  });
