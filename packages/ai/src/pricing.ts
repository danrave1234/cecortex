import type { AiProvider } from "@cecortex/domain";

interface TokenPricePer1M {
  inputUsd: number;
  outputUsd: number;
  /**
   * Input the provider read from its prompt cache, when its model page lists a price for it.
   * Without one, cached input is charged as ordinary input, so it is never below list price.
   */
  cachedInputUsd?: number;
}

const MODEL_PRICING: Record<string, TokenPricePer1M> = {
  // OpenAI models (USD per 1M tokens), standard tier, from OpenAI's model pages (checked
  // 2026-12-10). Customers' credits are charged from these, so they must not be below list price.
  // GPT-5.6 Luna and Terra after OpenAI's 2026-07-30 price cut.
  "gpt-5.6-luna": { inputUsd: 0.2, outputUsd: 1.2 },
  "gpt-5.6-terra": { inputUsd: 2.0, outputUsd: 12.0 },
  // Cached input $0.075 per 1M, a tenth of input, on OpenAI's model page (checked 2026-12-10).
  "gpt-5.4-mini": { inputUsd: 0.75, outputUsd: 4.5, cachedInputUsd: 0.075 },
  "gpt-5.4": { inputUsd: 2.5, outputUsd: 15.0 },
  "gpt-5.5": { inputUsd: 5.0, outputUsd: 30.0 },
  // Sources disagree on GPT-5.5 Pro ($30/$180 most often, $60/$480 once); check before offering it.
  "gpt-5.5-pro": { inputUsd: 30.0, outputUsd: 180.0 },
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

const finiteCount = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);

/** True when a model has its own price, so its spend is not estimated from another model's rate. */
export function hasModelPricing(model: string): boolean {
  return Object.hasOwn(MODEL_PRICING, model);
}

/**
 * Computes estimated model spend in integer USD micros ($1.00 = 1_000_000 micros).
 * `cachedInputTokens` is the part of `inputTokens` the provider read from its prompt cache.
 */
export function estimateModelCostUsdMicros(
  provider: AiProvider,
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedInputTokens = 0,
): number {
  const pricing: TokenPricePer1M =
    MODEL_PRICING[model] ??
    (provider === "cloudflare_workers_ai"
      ? { inputUsd: 0.05, outputUsd: 0.08 }
      : { inputUsd: 0.4, outputUsd: 1.6 });

  const input = finiteCount(inputTokens);
  // Cached tokens are counted inside the input total, so they can never be more than it.
  const cached = Math.min(finiteCount(cachedInputTokens), input);
  const usd =
    ((input - cached) / 1_000_000) * pricing.inputUsd +
    (cached / 1_000_000) * (pricing.cachedInputUsd ?? pricing.inputUsd) +
    (finiteCount(outputTokens) / 1_000_000) * pricing.outputUsd;

  return Math.max(0, Math.round(usd * 1_000_000));
}

export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}
