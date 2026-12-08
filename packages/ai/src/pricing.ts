import type { AiProvider } from "@cecortex/domain";

interface TokenPricePer1M {
  inputUsd: number;
  outputUsd: number;
}

const MODEL_PRICING: Record<string, TokenPricePer1M> = {
  // OpenAI models (USD per 1M tokens)
  "gpt-5.4-mini": { inputUsd: 0.4, outputUsd: 1.6 },
  "gpt-5.4": { inputUsd: 2.0, outputUsd: 8.0 },
  "gpt-5.5": { inputUsd: 2.5, outputUsd: 10.0 },
  "gpt-5.5-pro": { inputUsd: 10.0, outputUsd: 40.0 },
  "gpt-4.1-mini": { inputUsd: 0.4, outputUsd: 1.6 },
  "gpt-4.1": { inputUsd: 2.0, outputUsd: 8.0 },
  "gpt-4o-mini": { inputUsd: 0.15, outputUsd: 0.6 },
  "gpt-4o": { inputUsd: 2.5, outputUsd: 10.0 },
  "text-embedding-3-small": { inputUsd: 0.02, outputUsd: 0 },

  // Cloudflare Workers AI neuron-equivalent rough cost above the 10k free neurons/day tier
  "@cf/meta/llama-3.1-8b-instruct": { inputUsd: 0.05, outputUsd: 0.08 },
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": { inputUsd: 0.29, outputUsd: 0.45 },
  "@cf/baai/bge-base-en-v1.5": { inputUsd: 0.01, outputUsd: 0 },
  "@cf/openai/whisper": { inputUsd: 0.02, outputUsd: 0 },
};

/** True when a model has its own price, so its spend is not estimated from another model's rate. */
export function hasModelPricing(model: string): boolean {
  return Object.hasOwn(MODEL_PRICING, model);
}

/**
 * Computes estimated model spend in integer USD micros ($1.00 = 1_000_000 micros).
 */
export function estimateModelCostUsdMicros(
  provider: AiProvider,
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const pricing =
    MODEL_PRICING[model] ??
    (provider === "cloudflare_workers_ai"
      ? { inputUsd: 0.05, outputUsd: 0.08 }
      : { inputUsd: 0.4, outputUsd: 1.6 });

  const usd =
    (Math.max(inputTokens, 0) / 1_000_000) * pricing.inputUsd +
    (Math.max(outputTokens, 0) / 1_000_000) * pricing.outputUsd;

  return Math.max(0, Math.round(usd * 1_000_000));
}

export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}
