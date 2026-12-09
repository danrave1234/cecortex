import { AI_PROVIDERS, ALLOWED_AI_MODELS } from "@cecortex/domain";
import { describe, expect, it } from "vitest";
import { estimateModelCostUsdMicros, hasModelPricing } from "../src/index.js";

describe("model pricing", () => {
  it("has a price for every model a workspace may select", () => {
    // A selectable model without a price would be billed at a default rate and under-report spend.
    for (const provider of AI_PROVIDERS) {
      for (const model of ALLOWED_AI_MODELS[provider]) {
        expect(hasModelPricing(model), `${provider}: ${model}`).toBe(true);
      }
    }
  });

  it("does not report a price for an unknown model", () => {
    expect(hasModelPricing("not-a-model")).toBe(false);
    expect(hasModelPricing("constructor")).toBe(false);
  });
});

describe("model cost", () => {
  it("charges GPT-5.4 mini's cached input at its cached price", () => {
    // 2,600 input at $0.75/M + 50 output at $4.50/M.
    expect(estimateModelCostUsdMicros("openai", "gpt-5.4-mini", 2_600, 50)).toBe(2_175);
    // 2,000 of the 2,600 read from cache at $0.075/M: 600 * 0.75 + 2,000 * 0.075 + 50 * 4.5.
    expect(estimateModelCostUsdMicros("openai", "gpt-5.4-mini", 2_600, 50, 2_000)).toBe(825);
  });

  it("charges cached input as ordinary input for a model without a cached price", () => {
    expect(estimateModelCostUsdMicros("openai", "gpt-5.6-luna", 2_600, 50, 2_000)).toBe(
      estimateModelCostUsdMicros("openai", "gpt-5.6-luna", 2_600, 50),
    );
  });

  it("never counts more cached tokens than input, nor bad counts", () => {
    expect(estimateModelCostUsdMicros("openai", "gpt-5.4-mini", 1_000, 0, 5_000)).toBe(75);
    expect(estimateModelCostUsdMicros("openai", "gpt-5.4-mini", 1_000, 0, -10)).toBe(750);
    expect(estimateModelCostUsdMicros("openai", "gpt-5.4-mini", 1_000, 0, Number.NaN)).toBe(750);
    expect(estimateModelCostUsdMicros("openai", "gpt-5.4-mini", Number.NaN, Number.NaN)).toBe(0);
  });
});
