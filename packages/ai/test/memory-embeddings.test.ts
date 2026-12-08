import { MEMORY_EMBEDDING_DIMENSIONS } from "@cecortex/domain";
import { describe, expect, it, vi } from "vitest";
import { AiProviderError, embedForMemory, EMBEDDING_BATCH_SIZE, type EmbeddingResult } from "../src/index.js";

const ROUTING = {
  tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  embeddingProvider: "cloudflare_workers_ai" as const,
  embeddingModel: "@cf/baai/bge-base-en-v1.5",
};

function fakeSource(dimensions = MEMORY_EMBEDDING_DIMENSIONS, dropOne = false) {
  return {
    embedTexts: vi.fn(async (texts: string[]): Promise<EmbeddingResult> => ({
      vectors: texts.slice(dropOne ? 1 : 0).map(() => new Array<number>(dimensions).fill(0.1)),
      providerUsed: "cloudflare_workers_ai",
      modelUsed: ROUTING.embeddingModel,
      usage: {
        provider: "cloudflare_workers_ai",
        model: ROUTING.embeddingModel,
        inputTokens: texts.length * 10,
        outputTokens: 0,
        totalTokens: texts.length * 10,
        estimatedCostUsdMicros: texts.length,
        latencyMs: 5,
      },
    })),
  };
}

describe("embedForMemory", () => {
  it("makes no call for an empty list", async () => {
    const source = fakeSource();
    expect(await embedForMemory(source, [], ROUTING)).toBeNull();
    expect(source.embedTexts).not.toHaveBeenCalled();
  });

  it("censors private details before the text is sent", async () => {
    const source = fakeSource();
    await embedForMemory(source, ["Card   4111 1111 1111 1111 on file"], ROUTING);
    expect(source.embedTexts).toHaveBeenCalledWith(["Card [card number] on file"], ROUTING);
  });

  it("batches large inputs and sums their usage", async () => {
    const source = fakeSource();
    const texts = Array.from({ length: EMBEDDING_BATCH_SIZE * 2 + 5 }, (_, i) => `chunk ${i}`);
    const result = await embedForMemory(source, texts, ROUTING);
    expect(source.embedTexts).toHaveBeenCalledTimes(3);
    expect(result?.vectors).toHaveLength(texts.length);
    expect(result?.usage.inputTokens).toBe(texts.length * 10);
    expect(result?.usage.estimatedCostUsdMicros).toBe(texts.length);
  });

  it("refuses vectors of the wrong size or count", async () => {
    await expect(embedForMemory(fakeSource(384), ["a"], ROUTING)).rejects.toThrow(AiProviderError);
    await expect(embedForMemory(fakeSource(MEMORY_EMBEDDING_DIMENSIONS, true), ["a", "b"], ROUTING)).rejects.toThrow(/Expected 2/);
  });
});
