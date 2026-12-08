import { beforeEach, describe, expect, it } from "vitest";
import {
  createSeededMemoryRepository,
  type SeededFoundationFixtures,
} from "@cecortex/db";
import { createApiApp } from "../src/app.js";
import type { AuthVerifier } from "../src/auth.js";

describe("@cecortex/api Phase 1 Foundation Worker HTTP API", () => {
  let fixtures: SeededFoundationFixtures;
  let app: ReturnType<typeof createApiApp>;

  const INTERNAL_KEY = "test-internal-metering-key-32bytes";

  beforeEach(async () => {
    fixtures = await createSeededMemoryRepository();

    const tokenMap: Record<string, { userId: string; email: string; fullName: string }> = {
      "token-maria": {
        userId: fixtures.users.mariaId,
        email: "maria@santosrealty.ph",
        fullName: "Maria Santos",
      },
      "token-elena": {
        userId: fixtures.users.elenaId,
        email: "elena@harborstone.realty",
        fullName: "Elena Vance",
      },
      "token-marco": {
        userId: fixtures.users.marcoId,
        email: "marco@harborstone.realty",
        fullName: "Marco Reyes",
      },
    };

    const authVerifier: AuthVerifier = {
      async verifyBearerToken(token) {
        return tokenMap[token] ?? null;
      },
    };

    app = createApiApp({
      repository: fixtures.repository,
      authVerifier,
      internalApiKey: INTERNAL_KEY,
    });
  });

  it("returns health check with correlation ID", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBeTruthy();
    const body = (await res.json()) as { status: string; phase: string };
    expect(body.status).toBe("ok");
    expect(body.phase).toBe("phase-2-events-and-hybrid-ai");
  });

  it("rejects unauthenticated requests with 401", async () => {
    const res = await app.request("/v1/tenants");
    expect(res.status).toBe(401);
  });

  it("enforces cross-tenant isolation and RBAC permissions", async () => {
    // Maria (Tenant A) cannot read Tenant B overview
    const crossTenant = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}`,
      { headers: { Authorization: "Bearer token-maria" } },
    );
    expect(crossTenant.status).toBe(403);

    // Marco (Brokerage Agent) can read Tenant B overview, but CANNOT update branding
    const agentRead = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}`,
      { headers: { Authorization: "Bearer token-marco" } },
    );
    expect(agentRead.status).toBe(200);

    const agentBrandingWrite = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}/branding`,
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer token-marco",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ productName: "Unauthorized Rename" }),
      },
    );
    expect(agentBrandingWrite.status).toBe(403);

    // Elena (Brokerage Owner) CAN update branding and an audit log is written
    const ownerBrandingWrite = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}/branding`,
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer token-elena",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          productName: "Harborstone Prime",
          accentColor: "#0EA5E9",
        }),
      },
    );
    expect(ownerBrandingWrite.status).toBe(200);

    const auditRes = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}/audit-logs`,
      { headers: { Authorization: "Bearer token-elena" } },
    );
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { items: Array<{ action: string }> };
    expect(auditBody.items[0]?.action).toBe("branding.updated");
  });

  it("blocks team invitations on independent_agent workspaces and protects last owner", async () => {
    const inviteRes = await app.request(
      `/v1/tenants/${fixtures.tenants.independentTenantId}/invitations`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-maria",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "helper@santosrealty.ph", role: "agent" }),
      },
    );
    expect(inviteRes.status).toBe(422);

    const demoteLastOwner = await app.request(
      `/v1/tenants/${fixtures.tenants.independentTenantId}/members/${fixtures.users.mariaId}`,
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer token-maria",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ role: "admin" }),
      },
    );
    expect(demoteLastOwner.status).toBe(409);
  });

  it("updates proactive voice calling preferences and evaluates call eligibility", async () => {
    const putPrefs = await app.request(
      `/v1/tenants/${fixtures.tenants.independentTenantId}/preferences/me`,
      {
        method: "PUT",
        headers: {
          Authorization: "Bearer token-maria",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          timezone: "Asia/Manila",
          quietHoursEnabled: true,
          quietHoursStart: "22:00",
          quietHoursEnd: "07:00",
          proactiveCallsEnabled: true,
          callMinUrgency: "urgent",
          callCooldownSeconds: 300,
        }),
      },
    );
    expect(putPrefs.status).toBe(200);

    // 06:30 UTC = 14:30 Asia/Manila -> should initiate proactive call
    const dayCall = await app.request(
      `/v1/tenants/${fixtures.tenants.independentTenantId}/calls/evaluate`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-maria",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          eventId: "evt-oakwood-1",
          category: "high_intent_inquiry",
          urgency: "urgent",
          occurredAt: "2026-12-08T06:30:00.000Z",
        }),
      },
    );
    expect(dayCall.status).toBe(200);
    const dayBody = (await dayCall.json()) as {
      decision: { shouldCall: boolean; reason: string };
    };
    expect(dayBody.decision.shouldCall).toBe(true);
    expect(dayBody.decision.reason).toBe("eligible_for_proactive_call");

    // 16:00 UTC = 00:00 Asia/Manila -> suppressed by quiet hours
    const nightCall = await app.request(
      `/v1/tenants/${fixtures.tenants.independentTenantId}/calls/evaluate`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-maria",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          eventId: "evt-oakwood-2",
          category: "high_intent_inquiry",
          urgency: "urgent",
          occurredAt: "2026-12-08T16:00:00.000Z",
        }),
      },
    );
    expect(nightCall.status).toBe(200);
    const nightBody = (await nightCall.json()) as {
      decision: { shouldCall: boolean; reason: string };
    };
    expect(nightBody.decision.shouldCall).toBe(false);
    expect(nightBody.decision.reason).toBe("quiet_hours_active");
  });

  it("meters usage idempotently via timing-safe internal key without double counting", async () => {
    const payload = {
      category: "voice_call_seconds",
      provider: "elevenlabs",
      model: "conversational-v1",
      quantity: 120,
      estimatedCostUsdMicros: 150000,
      idempotencyKey: "call-session-991",
    };

    const first = await app.request(
      `/v1/tenants/${fixtures.tenants.independentTenantId}/usage`,
      {
        method: "POST",
        headers: {
          "x-cecortex-internal-key": INTERNAL_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as {
      deduplicated: boolean;
      evaluation: { metrics: { voiceCallSeconds: { used: number } } };
    };
    expect(firstBody.deduplicated).toBe(false);
    const usedAfterFirst = firstBody.evaluation.metrics.voiceCallSeconds.used;

    // Replay with identical idempotencyKey -> 200 deduplicated, usage unchanged
    const replay = await app.request(
      `/v1/tenants/${fixtures.tenants.independentTenantId}/usage`,
      {
        method: "POST",
        headers: {
          "x-cecortex-internal-key": INTERNAL_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );
    expect(replay.status).toBe(200);
    const replayBody = (await replay.json()) as {
      deduplicated: boolean;
      evaluation: { metrics: { voiceCallSeconds: { used: number } } };
    };
    expect(replayBody.deduplicated).toBe(true);
    expect(replayBody.evaluation.metrics.voiceCallSeconds.used).toBe(usedAfterFirst);
  });

  it("hides billing data from agents on overview, blocks suspended tenants, blocks admin billing:manage escalation, and rejects >64KiB payloads with 413", async () => {
    // Agent (Marco) lacks billing:read -> overview returns null for quota/usage
    const agentOverview = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}`,
      { headers: { Authorization: "Bearer token-marco" } },
    );
    expect(agentOverview.status).toBe(200);
    const agentBody = (await agentOverview.json()) as {
      quota: unknown;
      monthlyUsage: unknown;
      quotaStatus: unknown;
    };
    expect(agentBody.quota).toBeNull();
    expect(agentBody.monthlyUsage).toBeNull();
    expect(agentBody.quotaStatus).toBeNull();

    // Oversized JSON body -> 413 PAYLOAD_TOO_LARGE
    const hugeBody = JSON.stringify({
      productName: "A".repeat(70 * 1024),
    });
    const tooLarge = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}/branding`,
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer token-elena",
          "Content-Type": "application/json",
        },
        body: hugeBody,
      },
    );
    expect(tooLarge.status).toBe(413);

    // Promote Marco to admin, then verify admin cannot self-grant billing:manage
    await fixtures.repository.updateMembership(
      fixtures.tenants.brokerageTenantId,
      fixtures.users.marcoId,
      { role: "admin" },
    );
    const selfEscalate = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}/members/${fixtures.users.marcoId}`,
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer token-marco",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ grantedPermissions: ["billing:manage"] }),
      },
    );
    expect(selfEscalate.status).toBe(403);

    // Suspending the workspace locks out even the owner
    await fixtures.repository.setTenantStatusForTest(
      fixtures.tenants.brokerageTenantId,
      "suspended",
    );
    const suspendedAccess = await app.request(
      `/v1/tenants/${fixtures.tenants.brokerageTenantId}`,
      { headers: { Authorization: "Bearer token-elena" } },
    );
    expect(suspendedAccess.status).toBe(403);
  });
});
