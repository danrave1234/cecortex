import { z } from "zod";
import { clampText } from "./ai-guard.js";
import { redactSensitive } from "./heard-speech.js";
import {
  evaluateProactiveCallDecision,
  EventUrgencySchema,
  type ProactiveCallCandidateEvent,
  type ProactiveCallDecisionReason,
  type UserDeliveryPreferences,
} from "./proactive-call-policy.js";

/**
 * Calls from Cece: she rings the user's phone through the CeCortex app (not a phone number),
 * the phone shows an incoming call even when the app is closed, and on answer the user talks
 * with her live in the app. These are the rules shared by the server that rings and the app.
 */

/** How long a call rings before it counts as missed. */
export const CALL_RING_SECONDS = 45;

export const CALL_STATUSES = ["ringing", "answered", "declined", "missed", "ended", "failed"] as const;
export type CeceCallStatus = (typeof CALL_STATUSES)[number];

export const CALL_ACTIONS = ["answer", "decline", "end"] as const;
export type CeceCallAction = (typeof CALL_ACTIONS)[number];
export const CeceCallActionSchema = z.enum(CALL_ACTIONS);

/** "test" is the user's own "Call me now"; "event" is something urgent that arrived. */
export const CALL_TRIGGERS = ["test", "event"] as const;
export type CeceCallTrigger = (typeof CALL_TRIGGERS)[number];

/** A device that can ring: an Android phone through Firebase, an iPhone through a PushKit VoIP push. */
export const PUSH_DEVICE_KINDS = ["fcm", "apns_voip"] as const;
export type PushDeviceKind = (typeof PUSH_DEVICE_KINDS)[number];

const FCM_TOKEN = /^[A-Za-z0-9_:-]{20,4096}$/;
const APNS_TOKEN = /^[0-9a-f]{64,200}$/;

export const PushDeviceInputSchema = z
  .object({
    kind: z.enum(PUSH_DEVICE_KINDS),
    token: z.string().trim(),
    /** Which APNs server the token belongs to: debug builds get sandbox tokens. */
    apnsEnvironment: z.enum(["sandbox", "production"]).optional(),
    appVersion: z.string().trim().max(40).optional(),
    deviceName: z.string().trim().max(80).optional(),
  })
  .superRefine((value, ctx) => {
    const valid = value.kind === "fcm" ? FCM_TOKEN.test(value.token) : APNS_TOKEN.test(value.token.toLowerCase());
    if (!valid) ctx.addIssue({ code: "custom", path: ["token"], message: "Not a push token for this kind of device." });
    if (value.kind === "apns_voip" && !value.apnsEnvironment) {
      ctx.addIssue({ code: "custom", path: ["apnsEnvironment"], message: "An iPhone token needs its APNs environment." });
    }
  })
  .transform((value) => ({
    ...value,
    token: value.kind === "apns_voip" ? value.token.toLowerCase() : value.token,
  }));
export type PushDeviceInput = z.infer<typeof PushDeviceInputSchema>;

/**
 * The status a call moves to. A call that is still ringing after its ring window has been
 * missed, whatever arrives late. Anything else that does not fit the lifecycle is refused.
 */
export function nextCallStatus(
  current: CeceCallStatus,
  action: CeceCallAction,
  ringUntil: Date,
  now: Date = new Date(),
): { ok: true; status: CeceCallStatus } | { ok: false; status: CeceCallStatus } {
  const effective = effectiveCallStatus(current, ringUntil, now);
  if (effective === "ringing") {
    if (action === "answer") return { ok: true, status: "answered" };
    if (action === "decline") return { ok: true, status: "declined" };
    // Hanging up before it was answered: the caller cancelled, so it ended unanswered.
    return { ok: true, status: "missed" };
  }
  if (effective === "answered" && action === "end") return { ok: true, status: "ended" };
  // Ending a call that is already over is harmless and repeated by both ends.
  if (action === "end" && effective !== "answered") return { ok: true, status: effective };
  return { ok: false, status: effective };
}

/** A stored "ringing" call whose ring window has passed is missed. */
export function effectiveCallStatus(current: CeceCallStatus, ringUntil: Date, now: Date = new Date()): CeceCallStatus {
  if (current === "ringing" && now.getTime() > ringUntil.getTime()) return "missed";
  return current;
}

export type CallPlanReason = ProactiveCallDecisionReason | "test_call" | "no_devices";

export interface CallPlan {
  ring: boolean;
  reason: CallPlanReason;
  /** Where the news goes instead when she does not ring. */
  fallbackChannel: "push_notification" | "inbox_only";
}

type CallPrefs = Pick<
  UserDeliveryPreferences,
  | "timezone"
  | "quietHoursEnabled"
  | "quietHoursStart"
  | "quietHoursEnd"
  | "pushEnabled"
  | "proactiveCallsEnabled"
  | "callMinUrgency"
  | "callCooldownSeconds"
  | "callAllowedCategories"
  | "callActionPermissions"
>;

/**
 * Whether to ring. A test call is the user asking for it right now, so quiet hours, the
 * urgency threshold and the cooldown do not apply; it still needs a phone that can ring.
 * A call for an event goes through the user's own call preferences first.
 */
export function planCeceCall(input: {
  trigger: CeceCallTrigger;
  prefs: CallPrefs;
  deviceCount: number;
  event?: Pick<ProactiveCallCandidateEvent, "category" | "urgency" | "occurredAt">;
  lastCallAt?: string | null;
  now?: Date;
}): CallPlan {
  const fallbackChannel = input.prefs.pushEnabled ? "push_notification" : "inbox_only";
  if (input.trigger === "event") {
    if (!input.event) return { ring: false, reason: "below_urgency_threshold", fallbackChannel };
    const decision = evaluateProactiveCallDecision(
      { ...input.event, lastCallAt: input.lastCallAt ?? null },
      input.prefs,
      input.now ?? new Date(),
    );
    if (!decision.shouldCall) {
      return { ring: false, reason: decision.reason, fallbackChannel: decision.fallbackChannel };
    }
  }
  if (input.deviceCount <= 0) return { ring: false, reason: "no_devices", fallbackChannel };
  return { ring: true, reason: input.trigger === "test" ? "test_call" : "eligible_for_proactive_call", fallbackChannel };
}

const SUMMARY_CHARS = 240;

/** What the call is about, safe to show on a lock screen and to speak: short, private details removed. */
export function callSummary(text: unknown): string {
  return redactSensitive(clampText(text, SUMMARY_CHARS)).redacted.replace(/\s+/g, " ").trim();
}

/** Her first words when the user picks up. */
export function buildCallOpener(input: {
  trigger: CeceCallTrigger;
  assistantName: string;
  firstName?: string | null;
  summary?: string | null;
}): string {
  const name = clampText(input.firstName ?? "", 40).trim();
  const hello = name ? `Hi ${name}, it's ${input.assistantName}.` : `Hi, it's ${input.assistantName}.`;
  if (input.trigger === "test") {
    return `${hello} This is the test call you asked for. I can hear you, so ask me anything, or say goodbye to hang up.`;
  }
  const summary = callSummary(input.summary ?? "");
  const about = summary ? (/[.!?]$/.test(summary) ? summary : `${summary}.`) : "Something urgent just came in.";
  return `${hello} ${about} What would you like me to do?`;
}

/** The short line shown on the incoming-call screen. */
export function callRingLine(trigger: CeceCallTrigger, summary?: string | null): string {
  if (trigger === "test") return "Test call";
  const short = callSummary(summary ?? "");
  return short ? clampText(short, 90) : "Something urgent came in";
}

/**
 * The push that rings the phone. Firebase data messages carry strings only, so every value is
 * a string; the iPhone push carries the same fields. No account details travel in it: the app
 * reads the call from the server with the user's own session once it is answered.
 */
export function callPushData(call: {
  callId: string;
  tenantSlug: string;
  callerName: string;
  ringLine: string;
  ringUntil: Date;
}): Record<string, string> {
  return {
    type: "cece_call",
    callId: call.callId,
    tenant: call.tenantSlug,
    caller: clampText(call.callerName, 40),
    line: clampText(call.ringLine, 90),
    ringUntil: call.ringUntil.toISOString(),
  };
}

/** Stops the ringing on the user's other phones once one answered or the call was cancelled. */
export function callCancelPushData(callId: string): Record<string, string> {
  return { type: "cece_call_cancel", callId };
}

/** What the events worker sends when something urgent arrived for a workspace member. */
export const EventCallRequestSchema = z.object({
  tenantId: z.string().uuid(),
  userId: z.string().uuid(),
  event: z.object({
    id: z.string().uuid().optional(),
    category: z.string().trim().min(1).max(64),
    urgency: EventUrgencySchema,
    summary: z.string().max(2000).optional(),
    occurredAt: z.string().datetime().optional(),
  }),
});
export type EventCallRequest = z.infer<typeof EventCallRequestSchema>;
