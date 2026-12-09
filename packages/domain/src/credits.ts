import { SERVER_LISTENING_USD_MICROS_PER_SECOND, type AssistantAllowance } from "./assistant-limits.js";

/**
 * Prepaid credits: every workspace has a balance. Admins add credits (a top-up, after the
 * customer pays); replies, the ElevenLabs voice and listening use them up at what they cost
 * the provider, converted to pesos and marked up. Free voices use none. At zero, Cece stops
 * until the next top-up.
 *
 * One credit is one peso of usage.
 */
export interface CreditRules {
  /** Pesos per US dollar, for turning provider prices into credits. */
  phpPerUsd: number;
  /** What customers pay over provider cost: 2 means a credit buys half a peso of provider cost. */
  markup: number;
  /** Credits every new workspace starts with. */
  starterCredits: number;
}

export const DEFAULT_CREDIT_RULES: CreditRules = { phpPerUsd: 58, markup: 2, starterCredits: 25 };

/** Credits a usage cost in USD micros (1,000,000 = $1) takes from the balance. */
export function creditsForCostMicros(costMicros: number, rules: CreditRules = DEFAULT_CREDIT_RULES): number {
  if (!Number.isFinite(costMicros) || costMicros <= 0) return 0;
  return (costMicros / 1_000_000) * rules.phpPerUsd * rules.markup;
}

/** The balance: everything granted, less what usage since credits began has cost. */
export function creditBalance(
  grantedCredits: number,
  usedCostMicros: number,
  rules: CreditRules = DEFAULT_CREDIT_RULES,
): number {
  const granted = Number.isFinite(grantedCredits) ? grantedCredits : 0;
  return Math.round((granted - creditsForCostMicros(usedCostMicros, rules)) * 100) / 100;
}

/**
 * What a balance allows. Anything above zero allows everything: one reply can take the balance
 * a little below zero, and the next top-up covers it. At zero or below, the workspace is locked
 * until credits are added.
 */
export function decideCreditAllowance(balance: number, rules: CreditRules = DEFAULT_CREDIT_RULES): AssistantAllowance {
  if (!(balance > 0)) {
    return {
      locked: true,
      modelReplies: false,
      paidVoice: false,
      serverListening: false,
      modelRepliesLeft: 0,
      serverListeningSecondsLeft: 0,
      preferredVoice: null,
      limited: ["out_of_credits"],
    };
  }
  const creditsPerListeningSecond = creditsForCostMicros(SERVER_LISTENING_USD_MICROS_PER_SECOND, rules);
  return {
    locked: false,
    modelReplies: true,
    paidVoice: true,
    serverListening: true,
    modelRepliesLeft: null,
    serverListeningSecondsLeft:
      creditsPerListeningSecond > 0 ? Math.floor(balance / creditsPerListeningSecond) : null,
    preferredVoice: "elevenlabs",
    limited: [],
  };
}
