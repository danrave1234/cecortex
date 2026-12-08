import { describe, expect, it } from "vitest";
import {
  canActorManageMember,
  CreateTenantInputSchema,
  estimateOpenAiCreditRunway,
  evaluateCallActionAuthorization,
  evaluateDeterministicEventFilter,
  evaluateProactiveCallDecision,
  evaluateQuotaStatus,
  hasPermission,
  normalizeIncomingWebhook,
  resolveEffectivePermissions,
  toBrandingCssVariables,
  UpdateBrandingInputSchema,
} from "../src/index.js";

describe("@cecortex/domain RBAC and role hierarchy", () => {
  it("resolves default permissions with explicit grants and revocations", () => {
    const perms = resolveEffectivePermissions(
      "agent",
      ["audit:read"],
      ["leads:write"],
    );
    expect(perms).toContain("audit:read");
    expect(perms).not.toContain("leads:write");
    expect(perms).toContain("calls:execute_actions");
  });

  it("denies permissions when membership is suspended", () => {
    expect(
      hasPermission({ role: "owner", status: "suspended" }, "tenant:manage"),
    ).toBe(false);
    expect(
      hasPermission({ role: "owner", status: "active" }, "tenant:manage"),
    ).toBe(true);
  });

  it("prevents admins from modifying or promoting owners", () => {
    expect(
      canActorManageMember({
        actorRole: "admin",
        targetCurrentRole: "owner",
        targetNextRole: "agent",
      }).allowed,
    ).toBe(false);

    expect(
      canActorManageMember({
        actorRole: "admin",
        targetCurrentRole: "agent",
        targetNextRole: "owner",
      }).allowed,
    ).toBe(false);

    expect(
      canActorManageMember({
        actorRole: "admin",
        targetCurrentRole: "agent",
        targetNextRole: "manager",
      }).allowed,
    ).toBe(true);

    expect(
      canActorManageMember({
        actorRole: "owner",
        targetCurrentRole: "admin",
        targetNextRole: "owner",
      }).allowed,
    ).toBe(true);
  });
});

describe("@cecortex/domain Proactive Voice Calling policy engine", () => {
  const basePrefs = {
    timezone: "Asia/Manila", // UTC+8
    quietHoursEnabled: true,
    quietHoursStart: "22:00",
    quietHoursEnd: "07:00",
    pushEnabled: true,
    proactiveCallsEnabled: true,
    callMinUrgency: "urgent" as const,
    callCooldownSeconds: 300,
    callAllowedCategories: [
      "high_intent_inquiry",
      "appointment_change",
      "time_sensitive_issue",
    ],
    callActionPermissions: {
      create_task: "pre_authorized" as const,
      add_note: "pre_authorized" as const,
      update_lead_status: "verbal_confirmation" as const,
      send_customer_reply: "verbal_confirmation" as const,
    },
  };

  it("initiates a proactive call for an urgent allowed inquiry outside quiet hours", () => {
    // 06:30 UTC = 14:30 Asia/Manila
    const decision = evaluateProactiveCallDecision(
      {
        category: "high_intent_inquiry",
        urgency: "urgent",
        occurredAt: "2026-12-08T06:30:00.000Z",
      },
      basePrefs,
    );

    expect(decision.shouldCall).toBe(true);
    expect(decision.reason).toBe("eligible_for_proactive_call");
    expect(decision.evaluatedLocalTime).toBe("14:30");
  });

  it("suppresses calls during overnight quiet hours in the user's timezone", () => {
    // 15:30 UTC = 23:30 Asia/Manila (inside 22:00 - 07:00 quiet hours)
    const lateNight = evaluateProactiveCallDecision(
      {
        category: "high_intent_inquiry",
        urgency: "urgent",
        occurredAt: "2026-12-08T15:30:00.000Z",
      },
      basePrefs,
    );
    expect(lateNight.shouldCall).toBe(false);
    expect(lateNight.reason).toBe("quiet_hours_active");
    expect(lateNight.fallbackChannel).toBe("inbox_only");

    // 22:15 UTC = 06:15 next day Asia/Manila (still inside 22:00 - 07:00)
    const earlyMorning = evaluateProactiveCallDecision(
      {
        category: "high_intent_inquiry",
        urgency: "urgent",
        occurredAt: "2026-12-08T22:15:00.000Z",
      },
      basePrefs,
    );
    expect(earlyMorning.shouldCall).toBe(false);
    expect(earlyMorning.reason).toBe("quiet_hours_active");
  });

  it("enforces cooldowns, urgency thresholds, and allowed categories", () => {
    const cooldownDecision = evaluateProactiveCallDecision(
      {
        category: "high_intent_inquiry",
        urgency: "urgent",
        occurredAt: "2026-12-08T06:32:00.000Z",
        lastCallAt: "2026-12-08T06:30:00.000Z",
      },
      basePrefs,
    );
    expect(cooldownDecision.shouldCall).toBe(false);
    expect(cooldownDecision.reason).toBe("cooldown_active");
    expect(cooldownDecision.fallbackChannel).toBe("push_notification");

    const belowUrgency = evaluateProactiveCallDecision(
      {
        category: "high_intent_inquiry",
        urgency: "important",
        occurredAt: "2026-12-08T06:30:00.000Z",
      },
      basePrefs,
    );
    expect(belowUrgency.shouldCall).toBe(false);
    expect(belowUrgency.reason).toBe("below_urgency_threshold");

    const disallowedCategory = evaluateProactiveCallDecision(
      {
        category: "routine_comment",
        urgency: "urgent",
        occurredAt: "2026-12-08T06:30:00.000Z",
      },
      basePrefs,
    );
    expect(disallowedCategory.shouldCall).toBe(false);
    expect(disallowedCategory.reason).toBe("category_not_allowed");
  });

  it("requires verbal confirmation for outbound customer replies during calls", () => {
    expect(
      evaluateCallActionAuthorization(
        "create_task",
        basePrefs.callActionPermissions,
        false,
      ),
    ).toBe("allowed");

    expect(
      evaluateCallActionAuthorization(
        "send_customer_reply",
        basePrefs.callActionPermissions,
        false,
      ),
    ).toBe("requires_verbal_confirmation");

    expect(
      evaluateCallActionAuthorization(
        "send_customer_reply",
        basePrefs.callActionPermissions,
        true,
      ),
    ).toBe("allowed");
  });
});

describe("@cecortex/domain usage quotas and branding", () => {
  it("evaluates warning and hard-stop states across tokens and voice call seconds", () => {
    const quota = {
      monthlyAiTokensLimit: 100000,
      monthlyVoiceCallSecondsLimit: 3600,
      monthlyEventsLimit: 10000,
      monthlyBudgetUsdMicros: 25000000,
      alertThresholdPercent: 80,
      hardStopOnLimit: true,
    };

    const warning = evaluateQuotaStatus(quota, {
      billingMonth: "2026-12-01",
      aiTokens: 50000,
      voiceCallSeconds: 3000, // 83.3%
      webhookEvents: 100,
      ttsCharacters: 0,
      pushNotifications: 10,
      estimatedCostUsdMicros: 5000000,
    });
    expect(warning.overallStatus).toBe("warning");
    expect(warning.hardStopped).toBe(false);
    expect(warning.metrics.voiceCallSeconds.status).toBe("warning");

    const exceeded = evaluateQuotaStatus(quota, {
      billingMonth: "2026-12-01",
      aiTokens: 100000,
      voiceCallSeconds: 600,
      webhookEvents: 100,
      ttsCharacters: 0,
      pushNotifications: 10,
      estimatedCostUsdMicros: 5000000,
    });
    expect(exceeded.overallStatus).toBe("exceeded");
    expect(exceeded.hardStopped).toBe(true);
  });

  it("validates tenant slug and branding hex colors", () => {
    expect(
      CreateTenantInputSchema.safeParse({
        name: "Oakwood Realty",
        slug: "oakwood-realty",
        tenantType: "brokerage",
      }).success,
    ).toBe(true);

    expect(
      UpdateBrandingInputSchema.safeParse({
        primaryColor: "not-a-hex",
      }).success,
    ).toBe(false);

    expect(
      toBrandingCssVariables({
        primaryColor: "#111827",
        accentColor: "#0D9488",
      }),
    ).toEqual({
      "--cecortex-primary": "#111827",
      "--cecortex-accent": "#0D9488",
    });
  });
});

describe("@cecortex/domain Phase 2 webhook normalization & OpenAI runway", () => {
  it("normalizes Meta Messenger inquiries with referral post_id and filters echoes deterministically", () => {
    const events = normalizeIncomingWebhook("facebook_page", {
      object: "page",
      entry: [
        {
          id: "fb_page_001",
          time: 1765180000,
          messaging: [
            {
              sender: { id: "psid_buyer_1" },
              recipient: { id: "fb_page_001" },
              timestamp: 1765180000000,
              message: {
                mid: "m_oakwood_01",
                text: "Is the Oakwood 3BR still available for cash viewing tomorrow?",
                referral: { post_id: "post_oakwood_3br", ad_id: "ad_991" },
              },
            },
            {
              sender: { id: "fb_page_001" },
              recipient: { id: "psid_buyer_1" },
              timestamp: 1765180005000,
              message: {
                mid: "m_echo_01",
                is_echo: true,
                text: "Thanks for reaching out!",
              },
            },
          ],
        },
      ],
    });

    expect(events.length).toBe(2);
    expect(events[0]?.externalAccountId).toBe("fb_page_001");
    expect(events[0]?.referralPostId).toBe("post_oakwood_3br");
    expect(events[0]?.referralAdId).toBe("ad_991");
    expect(evaluateDeterministicEventFilter(events[0]!).skipAi).toBe(false);

    expect(events[1]?.isEcho).toBe(true);
    expect(evaluateDeterministicEventFilter(events[1]!).skipAi).toBe(true);
  });

  it("estimates $100 OpenAI credit runway with edge deflection via Workers AI", () => {
    const runway = estimateOpenAiCreditRunway({
      remainingUsd: 100,
      model: "gpt-4.1-mini",
      edgeDeflectionRate: 0.65,
    });
    expect(runway.estimatedOpenAiInquiries).toBeGreaterThan(100_000);
    expect(runway.estimatedTotalEventsWithEdgeDeflection).toBeGreaterThan(
      runway.estimatedOpenAiInquiries,
    );
  });
});
