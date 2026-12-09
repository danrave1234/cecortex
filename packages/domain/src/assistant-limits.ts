/**
 * What each plan may use of the assistant, and the decision made before every paid call.
 *
 * A new workspace gets a one-time trial: enough model replies and server listening to see what
 * Cece does. When the trial's replies are used up the workspace is locked behind the paywall
 * until it moves to a paid plan. Paid plans have daily allowances instead, so one workspace
 * cannot run up an unbounded bill on the platform's provider keys.
 */
import type { PlanTier } from "./usage-accounting.js";

export interface AssistantPlanLimits {
  /** "trial" limits count everything the workspace has ever used; "day" limits reset at midnight UTC. */
  period: "trial" | "day";
  /** Replies written by a paid model in the period; null for no limit. */
  modelReplies: number | null;
  /** Seconds of speech sent to a paid transcription service in the period; null for no limit. */
  serverListeningSeconds: number | null;
  /** Whether replies may be spoken by a paid voice. When false she uses a free one. */
  paidVoice: boolean;
  /** Characters a paid voice may speak in the period; null for no limit. Past it, the free voice. */
  paidVoiceCharacters: number | null;
  /** The engine to speak with, overriding the server's setting; null to use the server's. */
  preferredVoice: "elevenlabs" | null;
}

/** `starter` is the free trial every new workspace begins on. */
export const ASSISTANT_PLAN_LIMITS: Record<PlanTier, AssistantPlanLimits> = {
  // The trial speaks with ElevenLabs, the fastest and steadiest voice measured, so the first
  // impression is the best one. 6,000 characters covers the 30 replies and her spoken briefs
  // (about $0.24 at $0.04 per 1,000); past it she uses the free voice.
  starter: {
    period: "trial",
    modelReplies: 30,
    serverListeningSeconds: 600,
    paidVoice: true,
    paidVoiceCharacters: 6_000,
    preferredVoice: "elevenlabs",
  },
  pro: { period: "day", modelReplies: 300, serverListeningSeconds: 3_600, paidVoice: true, paidVoiceCharacters: null, preferredVoice: null },
  brokerage: {
    period: "day",
    modelReplies: 1_500,
    serverListeningSeconds: 6 * 3_600,
    paidVoice: true,
    paidVoiceCharacters: null,
    preferredVoice: null,
  },
  enterprise: {
    period: "day",
    modelReplies: null,
    serverListeningSeconds: null,
    paidVoice: true,
    paidVoiceCharacters: null,
    preferredVoice: null,
  },
};

/**
 * Rough provider prices for what is not billed per token, in USD micros ($1 = 1,000,000), so
 * the admin dashboard can show what a workspace has cost. OpenAI's mini voice costs about
 * $0.015 a spoken minute (about 900 characters); ElevenLabs Flash $0.05 per 1,000
 * characters; OpenAI's mini transcription about $0.003 a minute.
 */
export const PAID_VOICE_USD_MICROS_PER_CHARACTER = 17;
/** ElevenLabs Flash: $0.05 per 1,000 characters on its API pricing page (checked 2026-12-10). */
export const ELEVENLABS_USD_MICROS_PER_CHARACTER = 50;
export const SERVER_LISTENING_USD_MICROS_PER_SECOND = 50;
/** ElevenLabs Scribe realtime (streaming listening): about $0.22 an hour, so 61 micros a second. */
export const STREAMING_LISTENING_USD_MICROS_PER_SECOND = 61;

export interface AssistantUsageSnapshot {
  /** Model replies in the plan's period: ever for a trial, today for a paid plan. */
  modelReplies: number;
  /** Seconds of server transcription in the plan's period. */
  serverListeningSeconds: number;
  /** Characters spoken by a paid voice in the plan's period; 0 when not tracked. */
  paidVoiceCharacters?: number;
}

/** A workspace's own trial size, when an admin has given it more or less than the plan's. */
export interface TrialOverride {
  modelReplies?: number | null;
  serverListeningSeconds?: number | null;
}

export type AssistantLimitReason = "trial_ended" | "out_of_credits" | "replies" | "listening" | "voice";

export interface AssistantAllowance {
  /** The trial is used up: nothing works until the workspace moves to a paid plan. */
  locked: boolean;
  modelReplies: boolean;
  paidVoice: boolean;
  serverListening: boolean;
  /** Model replies left in the period; null when there is no limit. */
  modelRepliesLeft: number | null;
  /** Seconds of server transcription left in the period; null when there is no limit. */
  serverListeningSecondsLeft: number | null;
  /** The engine to speak with when a paid voice is allowed; null for the server's setting. */
  preferredVoice: "elevenlabs" | null;
  limited: AssistantLimitReason[];
}

/** Everything allowed, for the developer's own machine. */
export const UNLIMITED_ALLOWANCE: AssistantAllowance = {
  locked: false,
  modelReplies: true,
  paidVoice: true,
  serverListening: true,
  modelRepliesLeft: null,
  serverListeningSecondsLeft: null,
  preferredVoice: null,
  limited: [],
};

/** Nothing paid, but not locked: a request without a workspace, or one whose usage cannot be read. */
export const FREE_ONLY_ALLOWANCE: AssistantAllowance = {
  locked: false,
  modelReplies: false,
  paidVoice: false,
  serverListening: false,
  modelRepliesLeft: 0,
  serverListeningSecondsLeft: 0,
  preferredVoice: null,
  limited: [],
};

const used = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);
const limitOf = (planValue: number | null, override: number | null | undefined) =>
  override === undefined || override === null ? planValue : Math.max(0, Math.floor(override));

/** The limits that apply to one workspace: its plan's, with any trial override an admin set. */
export function effectiveLimits(plan: PlanTier, override: TrialOverride = {}): AssistantPlanLimits {
  const limits = ASSISTANT_PLAN_LIMITS[plan];
  if (limits.period !== "trial") return limits;
  return {
    ...limits,
    modelReplies: limitOf(limits.modelReplies, override.modelReplies),
    serverListeningSeconds: limitOf(limits.serverListeningSeconds, override.serverListeningSeconds),
  };
}

export function decideAssistantAllowance(
  plan: PlanTier,
  usage: AssistantUsageSnapshot,
  override: TrialOverride = {},
): AssistantAllowance {
  const limits = effectiveLimits(plan, override);
  const repliesLeft = limits.modelReplies === null ? null : Math.max(0, limits.modelReplies - used(usage.modelReplies));
  const listeningLeft =
    limits.serverListeningSeconds === null
      ? null
      : Math.max(0, limits.serverListeningSeconds - used(usage.serverListeningSeconds));

  const voiceLeft =
    limits.paidVoiceCharacters === null ? null : Math.max(0, limits.paidVoiceCharacters - used(usage.paidVoiceCharacters ?? 0));

  const locked = limits.period === "trial" && repliesLeft === 0;
  const limited: AssistantLimitReason[] = [];
  if (locked) limited.push("trial_ended");
  else if (repliesLeft === 0) limited.push("replies");
  if (listeningLeft === 0) limited.push("listening");
  if (limits.paidVoice && voiceLeft === 0) limited.push("voice");

  const paidVoice = !locked && limits.paidVoice && voiceLeft !== 0;
  return {
    locked,
    modelReplies: !locked && repliesLeft !== 0,
    paidVoice,
    preferredVoice: paidVoice ? limits.preferredVoice : null,
    serverListening: !locked && listeningLeft !== 0,
    modelRepliesLeft: locked ? 0 : repliesLeft,
    serverListeningSecondsLeft: locked ? 0 : listeningLeft,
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
