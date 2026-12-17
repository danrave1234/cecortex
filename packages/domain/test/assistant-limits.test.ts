import { describe, expect, it } from "vitest";
import {
  ASSISTANT_PLAN_LIMITS,
  decideAssistantAllowance,
  effectiveLimits,
  estimateClipSeconds,
} from "../src/index.js";

const TRIAL_REPLIES = ASSISTANT_PLAN_LIMITS.starter.modelReplies ?? 0;
const TRIAL_LISTENING = ASSISTANT_PLAN_LIMITS.starter.serverListeningSeconds ?? 0;

describe("decideAssistantAllowance on the trial", () => {
  it("gives a new workspace model replies, server listening and the ElevenLabs voice", () => {
    expect(decideAssistantAllowance("starter", { modelReplies: 0, serverListeningSeconds: 0 })).toEqual({
      locked: false,
      modelReplies: true,
      paidVoice: true,
      serverListening: true,
      modelRepliesLeft: TRIAL_REPLIES,
      serverListeningSecondsLeft: TRIAL_LISTENING,
      preferredVoice: "elevenlabs",
      limited: [],
    });
  });

  it("moves the trial to the free voice once its voice characters are spoken", () => {
    const voice = ASSISTANT_PLAN_LIMITS.starter.paidVoiceCharacters ?? 0;
    expect(decideAssistantAllowance("starter", { modelReplies: 1, serverListeningSeconds: 0, paidVoiceCharacters: voice - 1 })).toMatchObject({
      paidVoice: true,
      preferredVoice: "elevenlabs",
    });
    const spent = decideAssistantAllowance("starter", { modelReplies: 1, serverListeningSeconds: 0, paidVoiceCharacters: voice });
    expect(spent).toMatchObject({ locked: false, modelReplies: true, paidVoice: false, preferredVoice: null });
    expect(spent.limited).toEqual(["voice"]);
  });

  it("counts down and locks the workspace when the trial's replies are used", () => {
    expect(decideAssistantAllowance("starter", { modelReplies: TRIAL_REPLIES - 1, serverListeningSeconds: 0 })).toMatchObject({
      locked: false,
      modelRepliesLeft: 1,
    });
    const ended = decideAssistantAllowance("starter", { modelReplies: TRIAL_REPLIES, serverListeningSeconds: 0 });
    expect(ended).toMatchObject({
      locked: true,
      modelReplies: false,
      paidVoice: false,
      preferredVoice: null,
      serverListening: false,
      modelRepliesLeft: 0,
      serverListeningSecondsLeft: 0,
    });
    expect(ended.limited).toEqual(["trial_ended"]);
  });

  it("stops server listening when its share runs out, without locking the trial", () => {
    const quiet = decideAssistantAllowance("starter", { modelReplies: 3, serverListeningSeconds: TRIAL_LISTENING });
    expect(quiet).toMatchObject({ locked: false, modelReplies: true, serverListening: false, serverListeningSecondsLeft: 0 });
    expect(quiet.limited).toEqual(["listening"]);
  });

  it("uses an admin's trial override in place of the plan's numbers", () => {
    expect(effectiveLimits("starter", { modelReplies: 100 })).toMatchObject({ modelReplies: 100, serverListeningSeconds: TRIAL_LISTENING });
    expect(decideAssistantAllowance("starter", { modelReplies: 50, serverListeningSeconds: 0 }, { modelReplies: 100 })).toMatchObject({
      locked: false,
      modelRepliesLeft: 50,
    });
    // A zero override ends the trial at once.
    expect(decideAssistantAllowance("starter", { modelReplies: 0, serverListeningSeconds: 0 }, { modelReplies: 0 }).locked).toBe(true);
  });

  it("does not let bad counts unlock anything or go negative", () => {
    const odd = decideAssistantAllowance("starter", { modelReplies: Number.NaN, serverListeningSeconds: -5 });
    expect(odd).toMatchObject({ locked: false, modelRepliesLeft: TRIAL_REPLIES, serverListeningSecondsLeft: TRIAL_LISTENING });
    expect(decideAssistantAllowance("starter", { modelReplies: 9e9, serverListeningSeconds: 0 }).modelRepliesLeft).toBe(0);
  });
});

describe("decideAssistantAllowance on paid plans", () => {
  it("never locks a paid plan; its daily replies stop and come back the next day", () => {
    const limit = ASSISTANT_PLAN_LIMITS.pro.modelReplies ?? 0;
    const done = decideAssistantAllowance("pro", { modelReplies: limit, serverListeningSeconds: 0 });
    expect(done).toMatchObject({ locked: false, modelReplies: false, paidVoice: true, serverListening: true });
    expect(done.limited).toEqual(["replies"]);
  });

  it("ignores trial overrides on paid plans", () => {
    expect(effectiveLimits("pro", { modelReplies: 1 })).toEqual(ASSISTANT_PLAN_LIMITS.pro);
  });

  it("has no limits on enterprise", () => {
    expect(decideAssistantAllowance("enterprise", { modelReplies: 1e6, serverListeningSeconds: 1e6 })).toMatchObject({
      locked: false,
      modelReplies: true,
      modelRepliesLeft: null,
      serverListeningSecondsLeft: null,
      limited: [],
    });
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
