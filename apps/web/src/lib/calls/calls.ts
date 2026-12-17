import {
  buildCallOpener,
  CALL_RING_SECONDS,
  callCancelPushData,
  type CallPlanReason,
  callPushData,
  callSummary,
  type CeceCallAction,
  type CeceCallStatus,
  type CeceCallTrigger,
  effectiveCallStatus,
  type EventUrgency,
  isUuid,
  nextCallStatus,
  planCeceCall,
  type PushDeviceInput,
  type UserDeliveryPreferences,
} from "@cecortex/domain";
import { createAdminClient } from "../supabase/server";
import { sendPush, type PushTarget } from "./push";

export const PHONE_COOKIE = "cecortex_call_device";

function db(...ids: string[]) {
  // Only checked ids reach a query, so one person can never reach another's phones or calls.
  if (!ids.every((id) => isUuid(id))) throw new Error("Calls were requested without valid ids.");
  const admin = createAdminClient();
  if (!admin) throw new Error("calls_unavailable");
  return admin;
}

export interface CeceCall {
  id: string;
  trigger: CeceCallTrigger;
  status: CeceCallStatus;
  summary: string;
  opener: string;
  ringUntil: string;
  answeredAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

interface CallRow {
  id: string;
  trigger: string;
  status: string;
  summary: string;
  opener: string;
  ring_until: string;
  answered_at: string | null;
  ended_at: string | null;
  created_at: string;
}

const CALL_COLUMNS = "id, trigger, status, summary, opener, ring_until, answered_at, ended_at, created_at";

function fromRow(row: CallRow): CeceCall {
  return {
    id: row.id,
    trigger: row.trigger === "event" ? "event" : "test",
    status: effectiveCallStatus(row.status as CeceCallStatus, new Date(row.ring_until)),
    summary: row.summary,
    opener: row.opener,
    ringUntil: row.ring_until,
    answeredAt: row.answered_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
  };
}

// ---------- Phones ----------

export interface PushDeviceSummary {
  kind: "fcm" | "apns_voip";
  deviceName: string | null;
  appVersion: string | null;
  lastSeenAt: string;
}

export async function registerDevice(userId: string, tenantId: string, device: PushDeviceInput): Promise<string> {
  const now = new Date().toISOString();
  const { data, error } = await db(userId, tenantId)
    .from("push_devices")
    .upsert(
      {
        user_id: userId,
        tenant_id: tenantId,
        kind: device.kind,
        token: device.token,
        apns_environment: device.kind === "apns_voip" ? device.apnsEnvironment : null,
        app_version: device.appVersion ?? null,
        device_name: device.deviceName ?? null,
        last_seen_at: now,
      },
      { onConflict: "kind,token" },
    )
    .select("id")
    .single();
  if (error || !data) throw new Error(`Could not save the phone: ${error?.message ?? "no row"}`);
  return data.id;
}

/** Constrain both identifiers. The phone may have been registered by a different account since. */
export async function removeDevice(userId: string, device: { id: string } | { token: string }): Promise<void> {
  const client = "id" in device ? db(userId, device.id) : db(userId);
  const query = client.from("push_devices").delete().eq("user_id", userId);
  const { error } = "id" in device ? await query.eq("id", device.id) : await query.eq("token", device.token);
  if (error) throw new Error(`Could not remove the phone: ${error.message}`);
}

export async function listDevices(userId: string, tenantId: string): Promise<PushDeviceSummary[]> {
  const { data, error } = await db(userId, tenantId)
    .from("push_devices")
    .select("kind, device_name, app_version, last_seen_at")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .order("last_seen_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(`Could not read phones: ${error.message}`);
  return ((data ?? []) as Array<{ kind: string; device_name: string | null; app_version: string | null; last_seen_at: string }>).map(
    (row) => ({
      kind: row.kind === "apns_voip" ? "apns_voip" : "fcm",
      deviceName: row.device_name,
      appVersion: row.app_version,
      lastSeenAt: row.last_seen_at,
    }),
  );
}

async function deviceTargets(userId: string, tenantId: string): Promise<Array<PushTarget & { id: string }>> {
  const { data, error } = await db(userId, tenantId)
    .from("push_devices")
    .select("id, kind, token, apns_environment")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .limit(20);
  if (error) throw new Error(`Could not read phones: ${error.message}`);
  return ((data ?? []) as Array<{ id: string; kind: string; token: string; apns_environment: string | null }>).map((row) => ({
    id: row.id,
    kind: row.kind === "apns_voip" ? "apns_voip" : "fcm",
    token: row.token,
    apnsEnvironment: row.apns_environment === "sandbox" ? "sandbox" : row.apns_environment === "production" ? "production" : null,
  }));
}

// ---------- Preferences ----------

type CallPrefs = Parameters<typeof planCeceCall>[0]["prefs"];

/** The same defaults as the user_delivery_preferences table, for a user who never changed them. */
const DEFAULT_PREFS: CallPrefs = {
  timezone: "UTC",
  quietHoursEnabled: true,
  quietHoursStart: "22:00:00",
  quietHoursEnd: "07:00:00",
  pushEnabled: true,
  proactiveCallsEnabled: true,
  callMinUrgency: "urgent",
  callCooldownSeconds: 300,
  callAllowedCategories: ["high_intent_inquiry", "appointment_change", "time_sensitive_issue"],
  callActionPermissions: {
    create_task: "pre_authorized",
    add_note: "pre_authorized",
    update_lead_status: "verbal_confirmation",
    send_customer_reply: "verbal_confirmation",
  },
};

export async function callPreferences(userId: string, tenantId: string): Promise<CallPrefs> {
  const { data, error } = await db(userId, tenantId)
    .from("user_delivery_preferences")
    .select(
      "timezone, quiet_hours_enabled, quiet_hours_start, quiet_hours_end, push_enabled, proactive_calls_enabled, call_min_urgency, call_cooldown_seconds, call_allowed_categories, call_action_permissions",
    )
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not read call preferences: ${error.message}`);
  if (!data) return DEFAULT_PREFS;
  const row = data as Record<string, unknown>;
  return {
    timezone: typeof row.timezone === "string" ? row.timezone : DEFAULT_PREFS.timezone,
    quietHoursEnabled: row.quiet_hours_enabled !== false,
    quietHoursStart: typeof row.quiet_hours_start === "string" ? row.quiet_hours_start : DEFAULT_PREFS.quietHoursStart,
    quietHoursEnd: typeof row.quiet_hours_end === "string" ? row.quiet_hours_end : DEFAULT_PREFS.quietHoursEnd,
    pushEnabled: row.push_enabled !== false,
    proactiveCallsEnabled: row.proactive_calls_enabled !== false,
    callMinUrgency: row.call_min_urgency === "important" ? "important" : "urgent",
    callCooldownSeconds: typeof row.call_cooldown_seconds === "number" ? row.call_cooldown_seconds : DEFAULT_PREFS.callCooldownSeconds,
    callAllowedCategories: Array.isArray(row.call_allowed_categories)
      ? row.call_allowed_categories.filter((c): c is string => typeof c === "string")
      : DEFAULT_PREFS.callAllowedCategories,
    callActionPermissions: {
      ...DEFAULT_PREFS.callActionPermissions,
      ...((row.call_action_permissions as UserDeliveryPreferences["callActionPermissions"] | null) ?? {}),
    },
  };
}

// ---------- Calls ----------

export type RingResult =
  | { rang: true; callId: string; devicesRung: number }
  | { rang: false; reason: CallPlanReason | "push_failed"; callId?: string };

/**
 * Rings the user's phones, if their call preferences allow it (a test call always may). The
 * call is stored first so the phone can read it once answered; if no phone took the push, it
 * is marked failed.
 */
export async function ringUser(input: {
  tenantId: string;
  tenantSlug: string;
  userId: string;
  assistantName: string;
  firstName: string;
  trigger: CeceCallTrigger;
  event?: { id?: string; category: string; urgency: EventUrgency; summary?: string; occurredAt?: string };
}): Promise<RingResult> {
  const client = db(input.userId, input.tenantId);
  const [prefs, targets, last] = await Promise.all([
    callPreferences(input.userId, input.tenantId),
    deviceTargets(input.userId, input.tenantId),
    client
      .from("cece_calls")
      .select("created_at")
      .eq("tenant_id", input.tenantId)
      .eq("user_id", input.userId)
      .eq("trigger", "event")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const plan = planCeceCall({
    trigger: input.trigger,
    prefs,
    deviceCount: targets.length,
    event: input.event,
    lastCallAt: (last.data as { created_at?: string } | null)?.created_at ?? null,
  });
  if (!plan.ring) return { rang: false, reason: plan.reason };

  const summary = callSummary(input.event?.summary ?? "");
  const ringUntil = new Date(Date.now() + CALL_RING_SECONDS * 1000);
  const { data, error } = await client
    .from("cece_calls")
    .insert({
      tenant_id: input.tenantId,
      user_id: input.userId,
      trigger: input.trigger,
      event_id: input.event?.id && isUuid(input.event.id) ? input.event.id : null,
      summary,
      opener: buildCallOpener({
        trigger: input.trigger,
        assistantName: input.assistantName,
        firstName: input.firstName,
        summary,
      }),
      ring_until: ringUntil.toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`Could not start the call: ${error?.message ?? "no row"}`);
  const callId = (data as { id: string }).id;

  const push = callPushData({
    callId,
    tenantSlug: input.tenantSlug,
    callerName: input.assistantName,
    trigger: input.trigger,
    ringUntil,
  });
  const outcomes = await Promise.all(targets.map((t) => sendPush(t, push, CALL_RING_SECONDS)));
  const stale = targets.filter((_, i) => outcomes[i] === "invalid_token").map((t) => t.id);
  if (stale.length > 0) await client.from("push_devices").delete().in("id", stale);
  const devicesRung = outcomes.filter((o) => o === "sent").length;

  await client
    .from("cece_calls")
    .update(devicesRung > 0 ? { devices_rung: devicesRung } : { status: "failed", ended_at: new Date().toISOString() })
    .eq("id", callId);
  if (devicesRung === 0) {
    return { rang: false, reason: outcomes.every((o) => o === "invalid_token") ? "no_devices" : "push_failed", callId };
  }
  return { rang: true, callId, devicesRung };
}

export async function readCall(userId: string, tenantId: string, callId: string): Promise<CeceCall | null> {
  const { data, error } = await db(userId, tenantId, callId)
    .from("cece_calls")
    .select(CALL_COLUMNS)
    .eq("id", callId)
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the call: ${error.message}`);
  return data ? fromRow(data as CallRow) : null;
}

/**
 * Answer, decline or hang up. When one phone answers or declines, the user's other Android
 * phones are told to stop ringing.
 */
export async function updateCall(
  userId: string,
  tenantId: string,
  callId: string,
  action: CeceCallAction,
): Promise<{ ok: boolean; call: CeceCall | null }> {
  const call = await readCall(userId, tenantId, callId);
  if (!call) return { ok: false, call: null };
  const next = nextCallStatus(call.status, action, new Date(call.ringUntil));
  if (!next.ok) return { ok: false, call };
  if (next.status === call.status) return { ok: true, call };

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status: next.status };
  if (next.status === "answered") patch.answered_at = now;
  if (next.status !== "answered") patch.ended_at = now;
  // Only a call still in the state just read is changed, so two phones answering at once cannot both win.
  const { data, error } = await db(userId, tenantId, callId)
    .from("cece_calls")
    .update(patch)
    .eq("id", callId)
    .eq("user_id", userId)
    .eq("status", call.status === "missed" ? "ringing" : call.status)
    .select(CALL_COLUMNS)
    .maybeSingle();
  if (error) throw new Error(`Could not update the call: ${error.message}`);
  if (!data) return { ok: false, call: await readCall(userId, tenantId, callId) };

  if (call.status === "ringing") {
    // Android phones only: an iPhone must report every VoIP push as a call, so it stops by its own timer.
    const others = (await deviceTargets(userId, tenantId)).filter((t) => t.kind === "fcm");
    await Promise.all(others.map((t) => sendPush(t, callCancelPushData(callId), 60)));
  }
  return { ok: true, call: fromRow(data as CallRow) };
}
