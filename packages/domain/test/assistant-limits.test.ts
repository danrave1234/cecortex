import { describe, expect, it } from "vitest";
import {
  ASSISTANT_PLAN_LIMITS,
  decideAssistantAllowance,
  estimateClipSeconds,
  type AssistantUsageSnapshot,
} from "../src/index.js";

const fresh: AssistantUsageSnapshot = {
  modelRepliesToday: 0,
  serverListeningSecondsToday: 0,
  monthlySpendUsdMicros: 0,
  monthlyBudgetUsdMicros: 25_000_000,
  hardStopOnLimit: true,
};

describe("decideAssistantAllowance", () => {
  it("gives a new trial workspace model replies and server listening but only a free voice", () => {
    expect(decideAssistantAllowance("starter", fresh)).toEqual({
      modelReplies: true,
      paidVoice: false,
      serverListening: true,
      serverListeningSecondsLeft: 600,
      limited: [],
    });
  });

  it("stops model replies at the daily allowance and keeps the rest", () => {
    const limit = ASSISTANT_PLAN_LIMITS.starter.modelRepliesPerDay ?? 0;
    const almost = decideAssistantAllowance("starter", { ...fresh, modelRepliesToday: limit - 1 });
    expect(almost.modelReplies).toBe(true);
    const used = decideAssistantAllowance("starter", { ...fresh, modelRepliesToday: limit });
    expect(used.modelReplies).toBe(false);
    expect(used.serverListening).toBe(true);
    expect(used.limited).toEqual(["daily_replies"]);
  });

  it("reports the listening seconds left and stops at zero", () => {
    expect(decideAssistantAllowance("starter", { ...fresh, serverListeningSecondsToday: 590 }).serverListeningSecondsLeft).toBe(10);
    const done = decideAssistantAllowance("starter", { ...fresh, serverListeningSecondsToday: 600 });
    expect(done.serverListening).toBe(false);
    expect(done.limited).toEqual(["daily_listening"]);
  });

  it("stops every paid call once a trial reaches its monthly budget, even without a hard stop", () => {
    const over = decideAssistantAllowance("starter", {
      ...fresh,
      monthlySpendUsdMicros: 25_000_000,
      hardStopOnLimit: false,
    });
    expect(over).toMatchObject({ modelReplies: false, paidVoice: false, serverListening: false, serverListeningSecondsLeft: 0 });
    expect(over.limited[0]).toBe("monthly_budget");
  });

  it("lets a paid plan without a hard stop run past its budget", () => {
    const pro = decideAssistantAllowance("pro", { ...fresh, monthlySpendUsdMicros: 99_000_000, hardStopOnLimit: false });
    expect(pro).toMatchObject({ modelReplies: true, paidVoice: true, serverListening: true });
    const stopped = decideAssistantAllowance("pro", { ...fresh, monthlySpendUsdMicros: 99_000_000 });
    expect(stopped.modelReplies).toBe(false);
  });

  it("treats a zero budget as no paid calls on a trial", () => {
    expect(decideAssistantAllowance("starter", { ...fresh, monthlyBudgetUsdMicros: 0 }).modelReplies).toBe(false);
  });

  it("has no daily limits on enterprise", () => {
    const big = decideAssistantAllowance("enterprise", { ...fresh, modelRepliesToday: 1e6, serverListeningSecondsToday: 1e6 });
    expect(big).toMatchObject({ modelReplies: true, serverListening: true, serverListeningSecondsLeft: null, limited: [] });
  });

  it("does not let bad counts unlock anything", () => {
    const odd = decideAssistantAllowance("starter", {
      ...fresh,
      modelRepliesToday: Number.NaN,
      monthlySpendUsdMicros: -5,
      monthlyBudgetUsdMicros: Number.NaN,
    });
    // A budget that cannot be read counts as zero, so a trial gets nothing paid.
    expect(odd.modelReplies).toBe(false);
  });
});

describe("estimateClipSeconds", () => {
  it("reads 16 kHz mono WAV by its size after the header", () => {
    expect(estimateClipSeconds(44 + 32_000 * 3, 16_000)).toBe(3);
    expect(estimateClipSeconds(44 + 100, 16_000)).toBe(1);
  });

  it("estimates compressed clips and never returns less than a second for real audio", () => {
    expect(estimateClipSeconds(8_000, null)).toBe(2);
    expect(estimateClipSeconds(10, null)).toBe(1);
    expect(estimateClipSeconds(0, null)).toBe(0);
  });
});
