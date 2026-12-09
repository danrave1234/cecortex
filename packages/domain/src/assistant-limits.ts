/**
 * What each plan may spend on the assistant, and the decision made before every paid call.
 *
 * Model replies, OpenAI voices and server transcription are paid from the platform's own
 * provider keys, so every workspace has a daily allowance and a monthly budget. When either
 * runs out the assistant keeps working on what costs nothing: her built-in rules, a free
 * voice, and on-device listening.
 */
import type { PlanTier } from "./usage-accounting.js";

export interface AssistantPlanLimits {
  /** Replies written by a paid model per UTC day; null for no daily limit. */
  modelRepliesPerDay: number | null;
  /** Seconds of speech sent to a paid transcription service per UTC day; null for no daily limit. */
  serverListeningSecondsPerDay: number | null;
  /** Whether replies may be spoken by a paid voice. When false she uses a free one. */
  paidVoice: boolean;
}

/** `starter` is the free trial every new workspace begins on. */
export const ASSISTANT_PLAN_LIMITS: Record<PlanTier, AssistantPlanLimits> = {
  starter: { modelRepliesPerDay: 40, serverListeningSecondsPerDay: 600, paidVoice: false },
  pro: { modelRepliesPerDay: 300, serverListeningSecondsPerDay: 3_600, paidVoice: true },
  brokerage: { modelRepliesPerDay: 1_500, serverListeningSecondsPerDay: 6 * 3_600, paidVoice: true },
  enterprise: { modelRepliesPerDay: null, serverListeningSecondsPerDay: null, paidVoice: true },
};

/**
 * Rough provider prices for what is not billed per token, in USD micros ($1 = 1,000,000).
 * OpenAI's mini voice costs about $0.015 a spoken minute, about 900 characters; its mini
 * transcription about $0.003 a minute. They only need to be close enough to stop a budget.
 */
export const PAID_VOICE_USD_MICROS_PER_CHARACTER = 17;
export const SERVER_LISTENING_USD_MICROS_PER_SECOND = 50;

export interface AssistantUsageSnapshot {
  modelRepliesToday: number;
  serverListeningSecondsToday: number;
  monthlySpendUsdMicros: number;
  monthlyBudgetUsdMicros: number;
  /** The plan stops paid calls at the budget rather than only warning. Trials always stop. */
  hardStopOnLimit: boolean;
}

export type AssistantLimitReason = "daily_replies" | "daily_listening" | "monthly_budget";

export interface AssistantAllowance {
  modelReplies: boolean;
  paidVoice: boolean;
  serverListening: boolean;
  /** Seconds of server transcription left today; null when there is no daily limit. */
  serverListeningSecondsLeft: number | null;
  /** Why something is unavailable, most important first; empty when nothing is limited. */
  limited: AssistantLimitReason[];
}

/** Everything allowed, for the developer's own machine. */
export const UNLIMITED_ALLOWANCE: AssistantAllowance = {
  modelReplies: true,
  paidVoice: true,
  serverListening: true,
  serverListeningSecondsLeft: null,
  limited: [],
};

/** Nothing paid: the public demo, and any workspace whose usage cannot be read. */
export const FREE_ONLY_ALLOWANCE: AssistantAllowance = {
  modelReplies: false,
  paidVoice: false,
  serverListening: false,
  serverListeningSecondsLeft: 0,
  limited: [],
};

const count = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

export function decideAssistantAllowance(plan: PlanTier, usage: AssistantUsageSnapshot): AssistantAllowance {
  const limits = ASSISTANT_PLAN_LIMITS[plan];
  const limited: AssistantLimitReason[] = [];

  const stopsAtBudget = usage.hardStopOnLimit || plan === "starter";
  const overBudget = stopsAtBudget && count(usage.monthlySpendUsdMicros) >= count(usage.monthlyBudgetUsdMicros);
  if (overBudget) limited.push("monthly_budget");

  const repliesLeft =
    limits.modelRepliesPerDay === null ? Infinity : limits.modelRepliesPerDay - count(usage.modelRepliesToday);
  if (repliesLeft <= 0) limited.push("daily_replies");

  const listeningLeft =
    limits.serverListeningSecondsPerDay === null
      ? null
      : Math.max(0, limits.serverListeningSecondsPerDay - count(usage.serverListeningSecondsToday));
  if (listeningLeft === 0) limited.push("daily_listening");

  return {
    modelReplies: !overBudget && repliesLeft > 0,
    paidVoice: !overBudget && limits.paidVoice,
    serverListening: !overBudget && (listeningLeft === null || listeningLeft > 0),
    serverListeningSecondsLeft: overBudget ? 0 : listeningLeft,
    limited,
  };
}

/** Seconds of audio in a clip, from a 16-bit mono WAV header when there is one, otherwise from its size. */
export function estimateClipSeconds(bytes: number, wavSampleRate: number | null): number {
  if (bytes <= 0) return 0;
  // Compressed browser recordings (Opus in WebM) run about 4 KB a second of speech.
  const bytesPerSecond = wavSampleRate && wavSampleRate > 0 ? wavSampleRate * 2 : 4_000;
  const audioBytes = wavSampleRate ? Math.max(0, bytes - 44) : bytes;
  return Math.max(1, Math.ceil(audioBytes / bytesPerSecond));
}
