import { z } from "zod";

export const EVENT_URGENCIES = ["digest", "important", "urgent"] as const;
export type EventUrgency = (typeof EVENT_URGENCIES)[number];
export const EventUrgencySchema = z.enum(EVENT_URGENCIES);

export const CALL_MIN_URGENCIES = ["urgent", "important"] as const;
export type CallMinUrgency = (typeof CALL_MIN_URGENCIES)[number];
export const CallMinUrgencySchema = z.enum(CALL_MIN_URGENCIES);

export const DIGEST_FREQUENCIES = ["off", "daily", "weekly"] as const;
export type DigestFrequency = (typeof DIGEST_FREQUENCIES)[number];
export const DigestFrequencySchema = z.enum(DIGEST_FREQUENCIES);

export const CALL_ACTION_PERMISSION_LEVELS = [
  "disabled",
  "verbal_confirmation",
  "pre_authorized",
] as const;
export type CallActionPermissionLevel =
  (typeof CALL_ACTION_PERMISSION_LEVELS)[number];
export const CallActionPermissionLevelSchema = z.enum(
  CALL_ACTION_PERMISSION_LEVELS,
);

export const CALL_ACTION_KEYS = [
  "create_task",
  "add_note",
  "update_lead_status",
  "send_customer_reply",
] as const;
export type CallActionKey = (typeof CALL_ACTION_KEYS)[number];

export const CallActionPermissionsSchema = z.object({
  create_task: CallActionPermissionLevelSchema.default("pre_authorized"),
  add_note: CallActionPermissionLevelSchema.default("pre_authorized"),
  update_lead_status: CallActionPermissionLevelSchema.default(
    "verbal_confirmation",
  ),
  send_customer_reply: CallActionPermissionLevelSchema.default(
    "verbal_confirmation",
  ),
});
export type CallActionPermissions = z.infer<typeof CallActionPermissionsSchema>;

export const TimeHHMMSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Time must be HH:MM or HH:MM:SS.");

export const UserDeliveryPreferencesSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  userId: z.string().uuid(),
  timezone: z.string().trim().min(1).max(80),
  quietHoursEnabled: z.boolean(),
  quietHoursStart: TimeHHMMSchema,
  quietHoursEnd: TimeHHMMSchema,
  pushEnabled: z.boolean(),
  digestFrequency: DigestFrequencySchema,
  proactiveCallsEnabled: z.boolean(),
  callMinUrgency: CallMinUrgencySchema,
  callCooldownSeconds: z.number().int().min(0).max(86400),
  callAllowedCategories: z.array(z.string().trim().min(1).max(64)),
  callActionPermissions: CallActionPermissionsSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type UserDeliveryPreferences = z.infer<
  typeof UserDeliveryPreferencesSchema
>;

export const UpdateDeliveryPreferencesInputSchema = z.object({
  timezone: z.string().trim().min(1).max(80).optional(),
  quietHoursEnabled: z.boolean().optional(),
  quietHoursStart: TimeHHMMSchema.optional(),
  quietHoursEnd: TimeHHMMSchema.optional(),
  pushEnabled: z.boolean().optional(),
  digestFrequency: DigestFrequencySchema.optional(),
  proactiveCallsEnabled: z.boolean().optional(),
  callMinUrgency: CallMinUrgencySchema.optional(),
  callCooldownSeconds: z.number().int().min(0).max(86400).optional(),
  callAllowedCategories: z.array(z.string().trim().min(1).max(64)).optional(),
  callActionPermissions: CallActionPermissionsSchema.partial().optional(),
});
export type UpdateDeliveryPreferencesInput = z.infer<
  typeof UpdateDeliveryPreferencesInputSchema
>;

export const ProactiveCallCandidateEventSchema = z.object({
  eventId: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(64),
  urgency: EventUrgencySchema,
  summary: z.string().trim().min(1).max(500).optional(),
  occurredAt: z.string().datetime().optional(),
  lastCallAt: z.string().datetime().nullable().optional(),
});
export type ProactiveCallCandidateEvent = z.infer<
  typeof ProactiveCallCandidateEventSchema
>;

export type ProactiveCallDecisionReason =
  | "eligible_for_proactive_call"
  | "proactive_calls_disabled"
  | "below_urgency_threshold"
  | "category_not_allowed"
  | "quiet_hours_active"
  | "cooldown_active";

export interface ProactiveCallDecision {
  shouldCall: boolean;
  fallbackChannel: "push_notification" | "inbox_only";
  reason: ProactiveCallDecisionReason;
  permittedActions: CallActionPermissions;
  evaluatedLocalTime: string;
}

const URGENCY_WEIGHT: Readonly<Record<EventUrgency, number>> = {
  digest: 1,
  important: 2,
  urgent: 3,
};

function parseMinutesOfDay(timeString: string): number {
  const parts = timeString.split(":");
  const hours = Number(parts[0] ?? 0);
  const minutes = Number(parts[1] ?? 0);
  return hours * 60 + minutes;
}

export function getLocalMinutesOfDay(
  date: Date,
  timezone: string,
): { minutesOfDay: number; formatted: string } {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }

  const parts = formatter.formatToParts(date);
  const rawHour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const formatted = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return { minutesOfDay: hour * 60 + minute, formatted };
}

export function isWithinQuietHours(
  currentMinutes: number,
  startTime: string,
  endTime: string,
): boolean {
  const start = parseMinutesOfDay(startTime);
  const end = parseMinutesOfDay(endTime);

  if (start === end) {
    return false;
  }

  // Overnight window (e.g. 22:00 -> 07:00)
  if (start > end) {
    return currentMinutes >= start || currentMinutes < end;
  }

  // Same-day window (e.g. 13:00 -> 15:00)
  return currentMinutes >= start && currentMinutes < end;
}

export function evaluateProactiveCallDecision(
  event: Pick<
    ProactiveCallCandidateEvent,
    "category" | "urgency" | "occurredAt" | "lastCallAt"
  >,
  prefs: Pick<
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
  >,
  nowOverride?: Date,
): ProactiveCallDecision {
  const now = nowOverride ?? (event.occurredAt ? new Date(event.occurredAt) : new Date());
  const local = getLocalMinutesOfDay(now, prefs.timezone);
  const fallbackChannel: "push_notification" | "inbox_only" = prefs.pushEnabled
    ? "push_notification"
    : "inbox_only";

  if (!prefs.proactiveCallsEnabled) {
    return {
      shouldCall: false,
      fallbackChannel,
      reason: "proactive_calls_disabled",
      permittedActions: prefs.callActionPermissions,
      evaluatedLocalTime: local.formatted,
    };
  }

  if (URGENCY_WEIGHT[event.urgency] < URGENCY_WEIGHT[prefs.callMinUrgency]) {
    return {
      shouldCall: false,
      fallbackChannel,
      reason: "below_urgency_threshold",
      permittedActions: prefs.callActionPermissions,
      evaluatedLocalTime: local.formatted,
    };
  }

  if (
    prefs.callAllowedCategories.length > 0 &&
    !prefs.callAllowedCategories.includes(event.category)
  ) {
    return {
      shouldCall: false,
      fallbackChannel,
      reason: "category_not_allowed",
      permittedActions: prefs.callActionPermissions,
      evaluatedLocalTime: local.formatted,
    };
  }

  if (
    prefs.quietHoursEnabled &&
    isWithinQuietHours(local.minutesOfDay, prefs.quietHoursStart, prefs.quietHoursEnd)
  ) {
    return {
      shouldCall: false,
      fallbackChannel: "inbox_only",
      reason: "quiet_hours_active",
      permittedActions: prefs.callActionPermissions,
      evaluatedLocalTime: local.formatted,
    };
  }

  if (event.lastCallAt && prefs.callCooldownSeconds > 0) {
    const elapsedSeconds = (now.getTime() - new Date(event.lastCallAt).getTime()) / 1000;
    if (elapsedSeconds >= 0 && elapsedSeconds < prefs.callCooldownSeconds) {
      return {
        shouldCall: false,
        fallbackChannel,
        reason: "cooldown_active",
        permittedActions: prefs.callActionPermissions,
        evaluatedLocalTime: local.formatted,
      };
    }
  }

  return {
    shouldCall: true,
    fallbackChannel,
    reason: "eligible_for_proactive_call",
    permittedActions: prefs.callActionPermissions,
    evaluatedLocalTime: local.formatted,
  };
}

export type CallActionAuthorizationOutcome =
  | "allowed"
  | "requires_verbal_confirmation"
  | "denied";

export function evaluateCallActionAuthorization(
  actionKey: CallActionKey,
  permissions: CallActionPermissions,
  hasVerbalConfirmation: boolean,
): CallActionAuthorizationOutcome {
  const policy = permissions[actionKey];
  if (policy === "disabled") {
    return "denied";
  }
  if (policy === "pre_authorized") {
    return "allowed";
  }
  return hasVerbalConfirmation ? "allowed" : "requires_verbal_confirmation";
}
