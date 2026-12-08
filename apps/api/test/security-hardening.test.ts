import { beforeEach, describe, expect, it, vi } from "vitest";
import { HybridModelRouter, type WorkersAiBinding } from "@cecortex/ai";
import {
  createSeededMemoryRepository,
  type FoundationRepository,
  type SeededFoundationFixtures,
} from "@cecortex/db";
import { toUtcBillingMonth, type NormalizedCloudEvent } from "@cecortex/domain";
import { createApiApp } from "../src/app.js";
import type { AuthVerifier } from "../src/auth.js";
import { processCloudEventById, type EventQueueMessage } from "../src/event-processor.js";
import { computeHmacSha256Hex } from "../src/webhook-security.js";

describe("@cecortex/api tenant isolation and abuse hardening", () => {
  let fixtures: SeededFoundationFixtures;
  let queued: EventQueueMessage[];
  let app: ReturnType<typeof createApiApp>;

  const INTERNAL_KEY = "test-internal-metering-key-32bytes";
  const MASTER_WEBHOOK_SECRET = "master-custom-webhook-secret-for-tests";
  const maria = { Authorization: "Bearer token-maria", "content-type": "application/json" };
  const elena = { Authorization: "Bearer token-elena", "content-type": "application/json" };

  beforeEach(async () => {
    fixtures = await createSeededMemoryRepository();
    queued = [];

    const tokens: Record<string, { userId: string; email: string; fullName: string }> = {
      "token-maria": { userId: fixtures.users.mariaId, email: "maria@santosrealty.ph", fullName: "Maria Santos" },
      "token-elena": { userId: fixtures.users.elenaId, email: "elena@harborstone.realty", fullName: "Elena Vance" },
      "token-marco": { userId: fixtures.users.marcoId, email: "marco@harborstone.realty", fullName: "Marco Reyes" },
    };
    const authVerifier: AuthVerifier = {
      async verifyBearerToken(token) {
        return tokens[token] ?? null;
      },
    };

    app = createApiApp({
      repository: fixtures.repository,
      authVerifier,
      internalApiKey: INTERNAL_KEY,
      enqueueEvent: async (msg) => {
        queued.push(msg);
      },
      webhookSecrets: { customWebhookSecret: MASTER_WEBHOOK_SECRET },
    });
  });

  interface CreatedWebhook {
    integration: { id: string; tenantId: string; externalAccountId: string; webhookSecretRef: string | null };
    webhook: { path: string; signingSecret: string } | null;
  }

  async function createCustomWebhook(tenantId: string, headers: Record<string, string>): Promise<CreatedWebhook> {
    const res = await app.request(`/v1/tenants/${tenantId}/integrations`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        provider: "custom_webhook",
        externalAccountId: "fb_page_maria_santos_01",
        displayName: "Website form",
        webhookSecretRef: "anything",
      }),
    });
    expect(res.status).toBe(201);
    return (await res.json()) as CreatedWebhook;
  }

  async function sendSigned(
    path: string,
    secret: string,
    body: string,
    timestampSeconds = Math.floor(Date.now() / 1000),
  ): Promise<Response> {
    const signature = await computeHmacSha256Hex(
      new TextEncoder().encode(`${timestampSeconds}.${body}`),
      secret,
    );
    return app.request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-cecortex-timestamp": String(timestampSeconds),
        "x-cecortex-signature-256": `sha256=${signature}`,
      },
      body,
    });
  }

  const inquiryBody = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({ externalEventId: "form-1", text: "Is the unit still available?", ...extra });

  describe("custom webhooks", () => {
    it("gives each integration its own secret and a server-chosen account id", async () => {
      const a = await createCustomWebhook(fixtures.tenants.independentTenantId, maria);
      const b = await createCustomWebhook(fixtures.tenants.brokerageTenantId, elena);

      // The caller asked for another workspace's page id; the server ignored it.
      expect(a.integration.externalAccountId).toMatch(/^cw_[0-9a-f-]{36}$/);
      expect(a.integration.externalAccountId).not.toBe(b.integration.externalAccountId);
      expect(a.integration.webhookSecretRef).toBeNull();
      expect(a.webhook?.path).toBe(`/webhooks/custom/${a.integration.id}`);
      expect(a.webhook?.signingSecret).toMatch(/^[0-9a-f]{64}$/);
      expect(a.webhook?.signingSecret).not.toBe(b.webhook?.signingSecret);
    });

    it("stores a signed event in the integration's own tenant whatever the body claims", async () => {
      const a = await createCustomWebhook(fixtures.tenants.independentTenantId, maria);
      const b = await createCustomWebhook(fixtures.tenants.brokerageTenantId, elena);

      const res = await sendSigned(
        a.webhook!.path,
        a.webhook!.signingSecret,
        inquiryBody({ externalAccountId: b.integration.externalAccountId }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { acceptedCount: number; events: Array<Record<string, unknown>> };
      expect(body.acceptedCount).toBe(1);
      // Nothing about where the event went is returned to the sender.
      expect(body.events).toEqual([{ deduplicated: false }]);

      expect(queued.map((m) => m.tenantId)).toEqual([fixtures.tenants.independentTenantId]);
      const inB = await fixtures.repository.listCloudEvents(fixtures.tenants.brokerageTenantId, 100);
      expect(inB.some((e) => e.externalEventId === "form-1")).toBe(false);
      const inA = await fixtures.repository.listCloudEvents(fixtures.tenants.independentTenantId, 100);
      const stored = inA.find((e) => e.externalEventId === "form-1");
      expect(stored?.normalized.externalAccountId).toBe(a.integration.externalAccountId);
    });

    it("rejects one tenant's secret on another tenant's webhook", async () => {
      const a = await createCustomWebhook(fixtures.tenants.independentTenantId, maria);
      const b = await createCustomWebhook(fixtures.tenants.brokerageTenantId, elena);

      const res = await sendSigned(b.webhook!.path, a.webhook!.signingSecret, inquiryBody());
      expect(res.status).toBe(401);
      expect(queued.length).toBe(0);
    });

    it("rejects the master secret, a stale timestamp, a missing timestamp and an unknown integration alike", async () => {
      const a = await createCustomWebhook(fixtures.tenants.independentTenantId, maria);
      const secret = a.webhook!.signingSecret;
      const now = Math.floor(Date.now() / 1000);

      expect((await sendSigned(a.webhook!.path, MASTER_WEBHOOK_SECRET, inquiryBody())).status).toBe(401);
      expect((await sendSigned(a.webhook!.path, secret, inquiryBody(), now - 3600)).status).toBe(401);
      expect((await sendSigned(a.webhook!.path, secret, inquiryBody(), now + 3600)).status).toBe(401);
      expect(
        (await sendSigned("/webhooks/custom/00000000-0000-4000-8000-000000000000", secret, inquiryBody())).status,
      ).toBe(401);
      expect((await sendSigned("/webhooks/custom/not-a-uuid", secret, inquiryBody())).status).toBe(401);

      // A signature over the body alone, with no timestamp, is the old replayable scheme.
      const bodyOnly = await computeHmacSha256Hex(new TextEncoder().encode(inquiryBody()), secret);
      const res = await app.request(a.webhook!.path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-cecortex-signature-256": `sha256=${bodyOnly}` },
        body: inquiryBody(),
      });
      expect(res.status).toBe(401);
      expect(queued.length).toBe(0);
    });

    it("no longer accepts custom events on the shared endpoint", async () => {
      const body = inquiryBody({ externalAccountId: "fb_page_maria_santos_01" });
      const signature = await computeHmacSha256Hex(new TextEncoder().encode(body), MASTER_WEBHOOK_SECRET);
      const res = await app.request("/webhooks/custom_webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "x-cecortex-signature-256": `sha256=${signature}` },
        body,
      });
      expect(res.status).toBe(400);
      expect(queued.length).toBe(0);
    });

    it("counts each stored event once in the workspace's usage", async () => {
      const a = await createCustomWebhook(fixtures.tenants.independentTenantId, maria);
      const before = await fixtures.repository.getMonthlyUsageRollup(
        fixtures.tenants.independentTenantId,
        toUtcBillingMonth(),
      );
      await sendSigned(a.webhook!.path, a.webhook!.signingSecret, inquiryBody());
      await sendSigned(a.webhook!.path, a.webhook!.signingSecret, inquiryBody());
      const after = await fixtures.repository.getMonthlyUsageRollup(
        fixtures.tenants.independentTenantId,
        toUtcBillingMonth(),
      );
      expect(after.webhookEvents - before.webhookEvents).toBe(1);
    });
  });

  describe("integrations", () => {
    it("refuses to connect a Facebook or Instagram account on the caller's word", async () => {
      for (const provider of ["facebook_page", "instagram_professional"]) {
        const res = await app.request(`/v1/tenants/${fixtures.tenants.brokerageTenantId}/integrations`, {
          method: "POST",
          headers: elena,
          body: JSON.stringify({ provider, externalAccountId: "fb_page_maria_santos_01", displayName: "Not mine" }),
        });
        expect(res.status).toBe(403);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code).toBe("VERIFIED_CONNECTION_REQUIRED");
      }
    });

    it("hides secret references and provider metadata from members who cannot manage integrations", async () => {
      const res = await app.request(`/v1/tenants/${fixtures.tenants.brokerageTenantId}/integrations`, {
        headers: { Authorization: "Bearer token-marco" },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ webhookSecretRef: unknown; metadata: unknown }> };
      expect(body.items.length).toBeGreaterThan(0);
      for (const item of body.items) {
        expect(item.webhookSecretRef).toBeNull();
        expect(item.metadata).toEqual({});
      }
    });
  });

  describe("usage and quotas", () => {
    const usageBody = JSON.stringify({
      category: "ai_tokens",
      provider: "openai",
      quantity: 0,
      idempotencyKey: "event:future:main",
    });

    it("lets only the platform write to the usage ledger", async () => {
      const byOwner = await app.request(`/v1/tenants/${fixtures.tenants.independentTenantId}/usage`, {
        method: "POST",
        headers: maria,
        body: usageBody,
      });
      expect(byOwner.status).toBe(403);

      const byPlatform = await app.request(`/v1/tenants/${fixtures.tenants.independentTenantId}/usage`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-cecortex-internal-key": INTERNAL_KEY },
        body: usageBody,
      });
      expect(byPlatform.status).toBe(201);
    });

    const inquiry: NormalizedCloudEvent = {
      externalAccountId: "fb_page_maria_santos_01",
      externalEventId: "mid_quota_probe",
      eventType: "messenger.message_received",
      senderId: "buyer_9",
      senderName: "Dana",
      text: "I am a cash buyer. Can I view the unit tomorrow?",
      isEcho: false,
      referralPostId: null,
      referralAdId: null,
      occurredAt: "2026-12-08T06:30:00.000Z",
      rawSnippet: {},
    };

    function buildRouter() {
      const workersRun = vi.fn().mockResolvedValue({
        response: JSON.stringify({
          classification: "high_intent_inquiry",
          urgency: "urgent",
          confidence: 0.97,
          propertyHint: null,
          summary: "Cash buyer requesting a viewing.",
        }),
      });
      // A fresh Response per call: a body can only be read once.
      const openAiFetch = vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      intent: "viewing_request",
                      urgency: "urgent",
                      summary: "Cash buyer wants a viewing tomorrow.",
                      extractedQuestions: [],
                      matchedPropertyRef: null,
                      suggestedReplyDraft: "I can check tomorrow's slots.",
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 350, completion_tokens: 90 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      );
      const modelRouter = new HybridModelRouter({
        openAiApiKey: "sk-test",
        workersAi: { run: workersRun } satisfies WorkersAiBinding,
        fetchImpl: openAiFetch as unknown as typeof fetch,
      });
      return { modelRouter, workersRun, openAiFetch };
    }

    async function ingestInquiry() {
      const { event } = await fixtures.repository.ingestCloudEvent({
        tenantId: fixtures.tenants.independentTenantId,
        integrationId: null,
        source: "webhook",
        provider: "facebook_page",
        externalEventId: inquiry.externalEventId,
        eventType: inquiry.eventType,
        signatureVerified: true,
        occurredAt: inquiry.occurredAt,
        payload: {},
        normalized: inquiry,
        correlationId: "c-quota",
      });
      return event;
    }

    it("makes no model call for a workspace that has no quota set", async () => {
      const event = await ingestInquiry();
      const { modelRouter, workersRun, openAiFetch } = buildRouter();
      const withoutQuota = new Proxy(fixtures.repository, {
        get(target, prop, receiver) {
          if (prop === "getTenantQuota") return async () => null;
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as FoundationRepository;

      const result = await processCloudEventById({
        eventId: event.id,
        tenantId: event.tenantId,
        attemptNumber: 1,
        repository: withoutQuota,
        modelRouter,
      });

      expect(result.outcome).toBe("dead_letter");
      expect(workersRun).not.toHaveBeenCalled();
      expect(openAiFetch).not.toHaveBeenCalled();
    });

    it("bills a replayed event again instead of dropping its usage as a duplicate", async () => {
      const event = await ingestInquiry();
      const { modelRouter, openAiFetch } = buildRouter();
      const tokensUsed = async () =>
        (await fixtures.repository.getMonthlyUsageRollup(event.tenantId, toUtcBillingMonth())).aiTokens;
      const run = () =>
        processCloudEventById({
          eventId: event.id,
          tenantId: event.tenantId,
          attemptNumber: 1,
          repository: fixtures.repository,
          modelRouter,
        });

      const start = await tokensUsed();
      expect((await run()).outcome).toBe("processed");
      const firstRun = (await tokensUsed()) - start;
      expect(firstRun).toBeGreaterThan(0);

      // Put the event back the way a replay does, then process it a second time.
      await fixtures.repository.updateCloudEventProcessing(event.tenantId, event.id, {
        status: "queued",
        attemptCount: 0,
        nextRetryAt: null,
        lastError: null,
      });
      expect((await run()).outcome).toBe("processed");

      expect(openAiFetch).toHaveBeenCalledTimes(2);
      expect((await tokensUsed()) - start).toBe(firstRun * 2);
    });

    it("keeps provider error text out of what the workspace can read", async () => {
      const event = await ingestInquiry();
      const failing = new HybridModelRouter({
        openAiApiKey: "sk-test",
        workersAi: {
          run: vi.fn().mockRejectedValue(new Error("upstream said: secret-prompt-text sk-live-123")),
        } satisfies WorkersAiBinding,
        fetchImpl: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.7:443")) as unknown as typeof fetch,
      });

      await processCloudEventById({
        eventId: event.id,
        tenantId: event.tenantId,
        attemptNumber: 1,
        repository: fixtures.repository,
        modelRouter: failing,
      });

      const saved = await fixtures.repository.getCloudEvent(event.tenantId, event.id);
      expect(saved?.lastError).toBeTruthy();
      expect(saved?.lastError).not.toMatch(/secret-prompt-text|sk-live|10\.0\.0\.7/);
      const attempts = await fixtures.repository.listEventProcessingAttempts(event.tenantId, event.id);
      for (const attempt of attempts) {
        expect(attempt.errorMessage ?? "").not.toMatch(/secret-prompt-text|sk-live|10\.0\.0\.7/);
      }
    });
  });

  describe("AI routing", () => {
    const patch = (body: Record<string, unknown>) =>
      app.request(`/v1/tenants/${fixtures.tenants.independentTenantId}/ai-routing`, {
        method: "PATCH",
        headers: maria,
        body: JSON.stringify(body),
      });

    it("accepts only models on the supported list", async () => {
      expect((await patch({ mainModel: "gpt-5.5-pro" })).status).toBe(422);
      expect((await patch({ mainModel: "o9-ultra-expensive" })).status).toBe(422);
      expect((await patch({ triageModel: "@cf/some/unlisted-model" })).status).toBe(422);
      expect((await patch({ mainModel: "gpt-4.1-mini" })).status).toBe(200);
    });

    it("rejects a supported model on the wrong provider", async () => {
      const res = await patch({ mainProvider: "openai", mainModel: "@cf/meta/llama-3.1-8b-instruct" });
      expect(res.status).toBe(422);
      expect((await patch({ reasoningModel: "@cf/meta/llama-3.1-8b-instruct" })).status).toBe(422);
    });
  });

  describe("request handling", () => {
    it("answers a malformed id with 404 instead of a database error", async () => {
      const tenant = await app.request("/v1/tenants/not-a-uuid", { headers: maria });
      expect(tenant.status).toBe(404);
      const nested = await app.request("/v1/tenants/1%27%20or%201=1/members", { headers: maria });
      expect(nested.status).toBe(404);
      const event = await app.request(
        `/v1/tenants/${fixtures.tenants.independentTenantId}/events/not-a-uuid`,
        { headers: maria },
      );
      expect(event.status).toBe(404);
    });

    it("rejects a malformed billing month", async () => {
      const res = await app.request(
        `/v1/tenants/${fixtures.tenants.independentTenantId}/usage?month=2026-13-01%27`,
        { headers: maria },
      );
      expect(res.status).toBe(422);
    });

    it("keeps a caller's request id only when it has a safe shape", async () => {
      const safe = await app.request("/health", { headers: { "x-request-id": "req_abc-123" } });
      expect(safe.headers.get("x-request-id")).toBe("req_abc-123");

      const unsafe = await app.request("/health", { headers: { "x-request-id": "x".repeat(500) } });
      expect(unsafe.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("does not say which value collided when a slug is taken", async () => {
      const res = await app.request("/v1/tenants", {
        method: "POST",
        headers: elena,
        body: JSON.stringify({ name: "Copycat", slug: "maria-santos-realty", tenantType: "brokerage" }),
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: { message: string } };
      expect(body.error.message).not.toContain("maria-santos-realty");
    });
  });
});
