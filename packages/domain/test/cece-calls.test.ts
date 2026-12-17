import { describe, expect, it } from "vitest";
import {
  buildCallOpener,
  callCancelPushData,
  callPushData,
  callRingLine,
  callSummary,
  effectiveCallStatus,
  nextCallStatus,
  planCeceCall,
  PushDeviceInputSchema,
} from "../src/index.js";

const prefs = {
  timezone: "Asia/Manila",
  quietHoursEnabled: true,
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  pushEnabled: true,
  proactiveCallsEnabled: true,
  callMinUrgency: "urgent" as const,
  callCooldownSeconds: 300,
  callAllowedCategories: ["high_intent_inquiry"],
  callActionPermissions: {
    create_task: "pre_authorized" as const,
    add_note: "pre_authorized" as const,
    update_lead_status: "verbal_confirmation" as const,
    send_customer_reply: "verbal_confirmation" as const,
  },
};

// 03:00 UTC is 11:00 in Manila, outside quiet hours; 15:00 UTC is 23:00, inside them.
const daytime = new Date("2026-12-10T03:00:00Z");
const night = new Date("2026-12-10T15:00:00Z");
const urgentInquiry = { category: "high_intent_inquiry", urgency: "urgent" as const };

describe("planCeceCall", () => {
  it("rings for an urgent event in an allowed category during the day", () => {
    expect(planCeceCall({ trigger: "event", prefs, deviceCount: 1, event: urgentInquiry, now: daytime })).toEqual({
      ring: true,
      reason: "eligible_for_proactive_call",
      fallbackChannel: "push_notification",
    });
  });

  it("follows quiet hours, the urgency threshold, categories, the cooldown and the off switch", () => {
    const plan = (overrides: Partial<Parameters<typeof planCeceCall>[0]>) =>
      planCeceCall({ trigger: "event", prefs, deviceCount: 1, event: urgentInquiry, now: daytime, ...overrides }).reason;
    expect(plan({ now: night })).toBe("quiet_hours_active");
    expect(plan({ event: { ...urgentInquiry, urgency: "important" } })).toBe("below_urgency_threshold");
    expect(plan({ event: { ...urgentInquiry, category: "spam" } })).toBe("category_not_allowed");
    expect(plan({ lastCallAt: new Date(daytime.getTime() - 60_000).toISOString() })).toBe("cooldown_active");
    expect(plan({ prefs: { ...prefs, proactiveCallsEnabled: false } })).toBe("proactive_calls_disabled");
    expect(plan({ event: undefined })).toBe("below_urgency_threshold");
  });

  it("sends nothing to a lock screen during quiet hours", () => {
    expect(planCeceCall({ trigger: "event", prefs, deviceCount: 1, event: urgentInquiry, now: night }).fallbackChannel).toBe(
      "inbox_only",
    );
  });

  it("rings a test call at night and with calls switched off, because the user asked for it", () => {
    const plan = planCeceCall({
      trigger: "test",
      prefs: { ...prefs, proactiveCallsEnabled: false },
      deviceCount: 2,
      now: night,
    });
    expect(plan).toMatchObject({ ring: true, reason: "test_call" });
  });

  it("does not ring without a phone that can ring", () => {
    expect(planCeceCall({ trigger: "test", prefs, deviceCount: 0 })).toMatchObject({ ring: false, reason: "no_devices" });
    expect(planCeceCall({ trigger: "event", prefs, deviceCount: 0, event: urgentInquiry, now: daytime })).toMatchObject({
      ring: false,
      reason: "no_devices",
    });
  });
});

describe("call lifecycle", () => {
  const ringUntil = new Date("2026-12-10T03:00:45Z");
  const during = new Date("2026-12-10T03:00:10Z");
  const after = new Date("2026-12-10T03:01:00Z");

  it("answers, declines and ends", () => {
    expect(nextCallStatus("ringing", "answer", ringUntil, during)).toEqual({ ok: true, status: "answered" });
    expect(nextCallStatus("ringing", "decline", ringUntil, during)).toEqual({ ok: true, status: "declined" });
    expect(nextCallStatus("answered", "end", ringUntil, after)).toEqual({ ok: true, status: "ended" });
  });

  it("counts a call that was hung up before it was answered as missed", () => {
    expect(nextCallStatus("ringing", "end", ringUntil, during)).toEqual({ ok: true, status: "missed" });
  });

  it("refuses an answer that arrives after the ring window", () => {
    expect(effectiveCallStatus("ringing", ringUntil, after)).toBe("missed");
    expect(nextCallStatus("ringing", "answer", ringUntil, after)).toEqual({ ok: false, status: "missed" });
  });

  it("refuses answering twice or answering a declined call, and lets either end hang up again", () => {
    expect(nextCallStatus("answered", "answer", ringUntil, during).ok).toBe(false);
    expect(nextCallStatus("declined", "answer", ringUntil, during).ok).toBe(false);
    expect(nextCallStatus("ended", "end", ringUntil, after)).toEqual({ ok: true, status: "ended" });
    expect(nextCallStatus("declined", "end", ringUntil, after)).toEqual({ ok: true, status: "declined" });
  });
});

describe("what the call says", () => {
  it("opens a test call by saying it is the test", () => {
    const line = buildCallOpener({ trigger: "test", assistantName: "Cece", firstName: "Ana" });
    expect(line.startsWith("Hi Ana, it's Cece. This is the test call you asked for.")).toBe(true);
  });

  it("opens an event call with what happened, private details removed", () => {
    const line = buildCallOpener({
      trigger: "event",
      assistantName: "Cece",
      firstName: "",
      summary: "Maria wants a viewing today, card 4111 1111 1111 1111",
    });
    expect(line.startsWith("Hi, it's Cece. Maria wants a viewing today")).toBe(true);
    expect(line).not.toContain("4111");
    expect(line.endsWith("What would you like me to do?")).toBe(true);
  });

  it("keeps business details out of a lock-screen push", () => {
    expect(callRingLine("test")).toBe("Test call");
    const event = {
      trigger: "event" as const,
      callId: "c1",
      tenantSlug: "acme",
      callerName: "Cece",
      ringUntil: new Date("2026-12-10T03:00:45Z"),
      summary: "Maria wants a viewing today",
      ringLine: "Maria wants a viewing today",
    };
    const data = callPushData(event);
    expect(data.line).toBe("Incoming call");
    expect(JSON.stringify(data)).not.toContain("Maria");
    expect(callSummary("  a\n\nb  ")).toBe("a b");
  });

  it("puts only strings in the push, and nothing private", () => {
    const data = callPushData({
      callId: "c1",
      tenantSlug: "acme",
      callerName: "Cece",
      trigger: "test",
      ringUntil: new Date("2026-12-10T03:00:45Z"),
    });
    expect(Object.values(data).every((v) => typeof v === "string")).toBe(true);
    expect(data).toEqual({
      type: "cece_call",
      callId: "c1",
      tenant: "acme",
      caller: "Cece",
      line: "Test call",
      ringUntil: "2026-12-10T03:00:45.000Z",
    });
    expect(callCancelPushData("c1")).toEqual({ type: "cece_call_cancel", callId: "c1" });
  });
});

describe("push device tokens", () => {
  it("accepts an Android token and an iPhone VoIP token", () => {
    expect(PushDeviceInputSchema.safeParse({ kind: "fcm", token: "dGVzdA:APA91b_abcdefghijklmnop" }).success).toBe(true);
    const ios = PushDeviceInputSchema.safeParse({ kind: "apns_voip", token: "AB".repeat(32), apnsEnvironment: "sandbox" });
    expect(ios.success && ios.data.token).toBe("ab".repeat(32));
  });

  it("refuses a malformed token or an iPhone token without its environment", () => {
    expect(PushDeviceInputSchema.safeParse({ kind: "fcm", token: "short" }).success).toBe(false);
    expect(PushDeviceInputSchema.safeParse({ kind: "fcm", token: "has spaces in it, not a token" }).success).toBe(false);
    expect(PushDeviceInputSchema.safeParse({ kind: "apns_voip", token: "zz".repeat(32), apnsEnvironment: "sandbox" }).success).toBe(
      false,
    );
    expect(PushDeviceInputSchema.safeParse({ kind: "apns_voip", token: "ab".repeat(32) }).success).toBe(false);
  });
});
