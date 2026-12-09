import { describe, expect, it } from "vitest";
import {
  creditBalance,
  creditsForCostMicros,
  decideCreditAllowance,
  DEFAULT_CREDIT_RULES,
  SERVER_LISTENING_USD_MICROS_PER_SECOND,
} from "../src/index.js";

const rules = { phpPerUsd: 58, markup: 2, starterCredits: 25 };

describe("credits", () => {
  it("turns provider cost into pesos, marked up", () => {
    // $0.01 of provider cost = 0.58 pesos = 1.16 credits at a 2x markup.
    expect(creditsForCostMicros(10_000, rules)).toBeCloseTo(1.16, 6);
    expect(creditsForCostMicros(0, rules)).toBe(0);
    expect(creditsForCostMicros(-5, rules)).toBe(0);
    expect(creditsForCostMicros(Number.NaN, rules)).toBe(0);
  });

  it("subtracts usage from what was granted", () => {
    expect(creditBalance(25, 0, rules)).toBe(25);
    expect(creditBalance(25, 100_000, rules)).toBeCloseTo(13.4, 2); // $0.10 used
    expect(creditBalance(25, 1_000_000, rules)).toBeCloseTo(-91, 2); // can go below zero
  });

  it("allows everything above zero and offers ElevenLabs", () => {
    const allowance = decideCreditAllowance(10, rules);
    expect(allowance).toMatchObject({ locked: false, modelReplies: true, paidVoice: true, serverListening: true });
    expect(allowance.preferredVoice).toBe("elevenlabs");
    const perSecond = creditsForCostMicros(SERVER_LISTENING_USD_MICROS_PER_SECOND, rules);
    expect(allowance.serverListeningSecondsLeft).toBe(Math.floor(10 / perSecond));
  });

  it("locks at zero or below until credits are added", () => {
    for (const balance of [0, -0.5, Number.NaN]) {
      expect(decideCreditAllowance(balance, rules)).toMatchObject({
        locked: true,
        modelReplies: false,
        paidVoice: false,
        serverListening: false,
        limited: ["out_of_credits"],
      });
    }
  });

  it("starts every workspace with 25 credits by default", () => {
    expect(DEFAULT_CREDIT_RULES.starterCredits).toBe(25);
  });
});
