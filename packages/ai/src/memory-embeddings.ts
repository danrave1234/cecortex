import {
  MEMORY_EMBEDDING_DIMENSIONS,
  redactSensitive,
  type TenantAiRoutingSettings,
} from "@cecortex/domain";
import { AiProviderError, type AiUsageRecord, type EmbeddingResult } from "./types.js";

/** Workers AI accepts at most 100 texts per bge embedding call. */
export const EMBEDDING_BATCH_SIZE = 100;

type EmbeddingRouting = Pick<TenantAiRoutingSettings, "tenantId" | "embeddingProvider" | "embeddingModel">;

export interface EmbeddingSource {
  embedTexts(texts: string[], routing: EmbeddingRouting): Promise<EmbeddingResult>;
}

/**
 * Embeds text for tenant memory: facts, document chunks and the per-turn query. Private
 * details are censored before the text leaves the process, requests are batched, and a
 * response with the wrong number or size of vectors is refused rather than stored.
 * Returns null for an empty list, which costs nothing.
 */
export async function embedForMemory(
  source: EmbeddingSource,
  texts: readonly string[],
  routing: EmbeddingRouting,
): Promise<EmbeddingResult | null> {
  if (texts.length === 0) return null;
  const censored = texts.map((t) => redactSensitive(t.replace(/\s+/g, " ").trim()).redacted);

  const vectors: number[][] = [];
  const usage: AiUsageRecord[] = [];
  let last: EmbeddingResult | null = null;

  for (let start = 0; start < censored.length; start += EMBEDDING_BATCH_SIZE) {
    const batch = censored.slice(start, start + EMBEDDING_BATCH_SIZE);
    const result = await source.embedTexts(batch, routing);
    const valid =
      result.vectors.length === batch.length &&
      result.vectors.every((v) => v.length === MEMORY_EMBEDDING_DIMENSIONS && v.every((x) => Number.isFinite(x)));
    if (!valid) {
      throw new AiProviderError(
        result.providerUsed,
        null,
        false,
        `Expected ${batch.length} embeddings of ${MEMORY_EMBEDDING_DIMENSIONS} numbers from ${result.modelUsed}.`,
      );
    }
    vectors.push(...result.vectors);
    usage.push(result.usage);
    last = result;
  }

  if (!last) return null;
  const sum = (pick: (u: AiUsageRecord) => number) => usage.reduce((total, u) => total + pick(u), 0);
  return {
    vectors,
    providerUsed: last.providerUsed,
    modelUsed: last.modelUsed,
    usage: {
      ...last.usage,
      inputTokens: sum((u) => u.inputTokens),
      outputTokens: sum((u) => u.outputTokens),
      totalTokens: sum((u) => u.totalTokens),
      estimatedCostUsdMicros: sum((u) => u.estimatedCostUsdMicros),
      latencyMs: sum((u) => u.latencyMs),
    },
  };
}
