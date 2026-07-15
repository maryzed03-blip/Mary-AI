// Pricing per 1M tokens (USD). Approximate public list prices — used only for cost estimates in UI.
export type ModelPricing = {
  provider: "openai" | "anthropic";
  id: string;
  label: string;
  inputPer1M: number;
  outputPer1M: number;
};

export const MODELS: ModelPricing[] = [
  { provider: "openai", id: "gpt-4o-mini", label: "GPT-4o mini", inputPer1M: 0.15, outputPer1M: 0.6 },
  { provider: "openai", id: "gpt-4o", label: "GPT-4o", inputPer1M: 2.5, outputPer1M: 10 },
  { provider: "openai", id: "gpt-4.1", label: "GPT-4.1", inputPer1M: 2.0, outputPer1M: 8 },
  { provider: "openai", id: "gpt-4.1-mini", label: "GPT-4.1 mini", inputPer1M: 0.4, outputPer1M: 1.6 },
  { provider: "anthropic", id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", inputPer1M: 3, outputPer1M: 15 },
  { provider: "anthropic", id: "claude-opus-4-1", label: "Claude Opus 4.1", inputPer1M: 15, outputPer1M: 75 },
  { provider: "anthropic", id: "claude-haiku-4-5", label: "Claude Haiku 4.5", inputPer1M: 1, outputPer1M: 5 },
];

export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_PRICE_PER_1M = 0.02;
export const EMBEDDING_DIMS = 1536;

export function findModel(id: string) {
  return MODELS.find((m) => m.id === id);
}

export function estimateCost(model: ModelPricing, promptTokens: number, completionTokens: number) {
  return (
    (promptTokens / 1_000_000) * model.inputPer1M +
    (completionTokens / 1_000_000) * model.outputPer1M
  );
}
