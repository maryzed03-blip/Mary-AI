import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const getUsageSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const supabase = context.supabase as any;
    const { data, error } = await supabase
      .from("usage_events")
      .select("provider, model, kind, prompt_tokens, completion_tokens, embedding_tokens, cost_usd, created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);

    const byModel = new Map<string, { provider: string; model: string; prompt: number; completion: number; embedding: number; cost: number; calls: number }>();
    let totalCost = 0;
    let totalTokens = 0;
    for (const r of data as any[]) {
      totalCost += Number(r.cost_usd) || 0;
      totalTokens += (r.prompt_tokens || 0) + (r.completion_tokens || 0) + (r.embedding_tokens || 0);
      const key = `${r.provider}/${r.model}`;
      const cur = byModel.get(key) ?? { provider: r.provider, model: r.model, prompt: 0, completion: 0, embedding: 0, cost: 0, calls: 0 };
      cur.prompt += r.prompt_tokens || 0;
      cur.completion += r.completion_tokens || 0;
      cur.embedding += r.embedding_tokens || 0;
      cur.cost += Number(r.cost_usd) || 0;
      cur.calls += 1;
      byModel.set(key, cur);
    }
    return {
      totalCost,
      totalTokens,
      byModel: Array.from(byModel.values()).sort((a, b) => b.cost - a.cost),
      recent: (data as any[]).slice(0, 20),
    };
  });
