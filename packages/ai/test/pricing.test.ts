import { AI_PROVIDERS, ALLOWED_AI_MODELS } from "@cecortex/domain";
import { describe, expect, it } from "vitest";
import { hasModelPricing } from "../src/index.js";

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
