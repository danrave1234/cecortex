import { beforeEach, describe, expect, it, vi } from "vitest";
import { HybridModelRouter, type WorkersAiBinding } from "@cecortex/ai";
import { toUtcBillingMonth } from "@cecortex/domain";
import {
  createSeededMemoryRepository,
  RepositoryError,
  type SeededFoundationFixtures,
} from "@cecortex/db";
import { createApiApp } from "../src/app.js";
import type { AuthVerifier } from "../src/auth.js";
import {
  consumeEventQueueBatch,
  enqueueCloudEvent,
  processCloudEventById,
  runScheduledHealthAndRetrySweep,
  type EventQueueMessage,
  type QueueMessageLike,
} from "../src/event-processor.js";
import { computeHmacSha256Hex } from "../src/webhook-security.js";

describe("@cecortex/api Phase 2 Webhook Gateway, Queue Consumer & Hybrid AI Pipeline", () => {
  let fixtures: SeededFoundationFixtures;
  let queued: EventQueueMessage[];
  let send: (message: EventQueueMessage) => Promise<void>;
  let app: ReturnType<typeof createApiApp>;

  const FB_APP_SECRET = "fb-app-secret-test-key";
  const FB_VERIFY_TOKEN = "fb-verify-token-test";

  beforeEach(async () => {
    fixtures = await createSeededMemoryRepository();
    queued = [];
    send = async (msg) => { queued.push(msg); };

    const authVerifier: AuthVerifier = {
      async verifyBearerToken(token) {
        if (token === "token-maria") {
          return {
            userId: fixtures.users.mariaId,
            email: "maria@santosrealty.ph",
            fullName: "Maria Santos",
          };
        }
        return null;
      },
    };

    app = createApiApp({
      repository: fixtures.repository,
      authVerifier,
      enqueueEvent: (msg) => send(msg),
      webhookSecrets: {
        facebookAppSecret: FB_APP_SECRET,
        facebookVerifyToken: FB_VERIFY_TOKEN,
      },
    });
  });

  it("verifies Meta GET /webhooks/facebook challenge safely (text/plain, rejects XSS or bad token)", async () => {
    const ok = await app.request(
      `/webhooks/facebook?hub.mode=subscribe&hub.verify_token=${FB_VERIFY_TOKEN}&hub.challenge=challenge_12345`,
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/plain");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await ok.text()).toBe("challenge_12345");

    const badToken = await app.request(
      `/webhooks/facebook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`,
    );
    expect(badToken.status).toBe(403);

    const xssChallenge = await app.request(
      `/webhooks/facebook?hub.mode=subscribe&hub.verify_token=${FB_VERIFY_TOKEN}&hub.challenge=%3Cscript%3Ealert(1)%3C/script%3E`,
    );
    expect(xssChallenge.status).toBe(400);
  });

  it("rejects invalid HMAC-SHA256 signatures and deduplicates repeated Meta webhook deliveries", async () => {
    const payload = JSON.stringify({
      object: "page",
      entry: [
        {
          id: "fb_page_maria_santos_01",
          time: 1765180000,
          messaging: [
            {
              sender: { id: "psid_999" },
              recipient: { id: "fb_page_maria_santos_01" },
              timestamp: 1765180000000,
              message: {
                mid: "mid_unique_oakwood_77",
                text: "Is Oakwood 3BR available for cash buyer viewing tomorrow?",
                referral: { post_id: "post_oakwood_3br" },
              },
            },
          ],
        },
      ],
    });

    const badSig = await app.request("/webhooks/facebook_page", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": "sha256=" + "0".repeat(64),
      },
      body: payload,
    });
    expect(badSig.status).toBe(401);
    expect(queued.length).toBe(0);

    const validHex = await computeHmacSha256Hex(
      new TextEncoder().encode(payload),
      FB_APP_SECRET,
    );

    const first = await app.request("/webhooks/facebook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": `sha256=${validHex}`,
      },
      body: payload,
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      acceptedCount: number;
      events: Array<{ deduplicated: boolean }>;
    };
    expect(firstBody.acceptedCount).toBe(1);
    expect(firstBody.events[0]?.deduplicated).toBe(false);
    expect(queued.length).toBe(1);

    // Exact duplicate webhook delivery must NOT re-queue
    const duplicate = await app.request("/webhooks/facebook_page", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": `sha256=${validHex}`,
      },
      body: payload,
    });
    expect(duplicate.status).toBe(200);
    const dupBody = (await duplicate.json()) as {
      events: Array<{ deduplicated: boolean }>;
    };
    expect(dupBody.events[0]?.deduplicated).toBe(true);
    expect(queued.length).toBe(1);
  });

  it("finishes an interrupted webhook on redelivery and counts the receipt once", async () => {
    const payload = JSON.stringify({
      object: "page",
      entry: [{
        id: "fb_page_maria_santos_01",
        messaging: [{
          sender: { id: "buyer" },
          timestamp: 1765180000000,
          message: { mid: "mid_outage", text: "Still available?" },
        }],
      }],
    });
    const signature = await computeHmacSha256Hex(new TextEncoder().encode(payload), FB_APP_SECRET);
    const deliver = () => app.request("/webhooks/facebook", {
      method: "POST",
      headers: { "x-hub-signature-256": `sha256=${signature}`, "content-type": "application/json" },
      body: payload,
    });
    const usage = () => fixtures.repository.getMonthlyUsageRollup(
      fixtures.tenants.independentTenantId, toUtcBillingMonth(),
    );
    const before = await usage();
    const workingSend = send;
    send = async () => { throw new Error("queue unavailable"); };
    expect((await deliver()).status).toBe(500);
    send = workingSend;
    expect((await deliver()).status).toBe(200);
    expect((await deliver()).status).toBe(200);
    expect(queued).toHaveLength(1);
    expect((await usage()).webhookEvents - before.webhookEvents).toBe(1);
  });

  describe("event recovery", () => {
    async function makeEvent(id: string) {
      const { repository, tenants } = fixtures;
      const tenantId = tenants.independentTenantId;
      const [sample] = await repository.listCloudEvents(tenantId);
      const { event } = await repository.ingestCloudEvent({
        tenantId,
        integrationId: null,
        source: "webhook",
        provider: "facebook_page",
        externalEventId: id,
        eventType: "messenger.echo",
        signatureVerified: true,
        occurredAt: sample!.occurredAt,
        payload: {},
        normalized: { ...sample!.normalized, eventType: "messenger.echo", externalEventId: id, isEcho: true },
      });
      const run = () => processCloudEventById({
        tenantId, eventId: event.id, repository, modelRouter: new HybridModelRouter({}),
      });
      return { event, run, read: () => repository.getCloudEvent(tenantId, event.id) };
    }

    it("does not roll back a fast consumer on an ambiguous send failure", async () => {
      const { event, run, read } = await makeEvent("fast");
      const result = enqueueCloudEvent(fixtures.repository, event, async () => {
        const outcomes = await Promise.all([run(), run()]);
        expect(outcomes.map((r) => r.outcome).sort()).toEqual(["already_settled", "skipped"]);
        throw new Error("send response lost");
      });
      await expect(result).rejects.toThrow("send response lost");
      expect(await read()).toMatchObject({ status: "skipped", attemptCount: 1 });
    });

    it("respects backoff and the persisted attempt budget across fresh messages", async () => {
      const { repository } = fixtures;
      const { event, run, read } = await makeEvent("budget");
      repository.getTenantById = async () => { throw new RepositoryError("TRANSIENT", "unavailable"); };
      expect((await run()).outcome).toBe("retry_scheduled");
      expect(await read()).toMatchObject({ status: "failed", attemptCount: 1 });
      expect((await run()).outcome).toBe("already_settled");
      await repository.updateCloudEventProcessing(event.tenantId, event.id, {
        status: "failed", attemptCount: event.maxAttempts - 1, nextRetryAt: new Date(0).toISOString(),
      });
      await runScheduledHealthAndRetrySweep({ repository, enqueueEvent: send });
      expect(queued).toHaveLength(1);
      expect((await run()).outcome).toBe("dead_letter");
      expect(await read()).toMatchObject({ status: "dead_letter", attemptCount: event.maxAttempts });
    });

    it("recovers due work even when checking integration expiry fails", async () => {
      const { repository } = fixtures;
      const { event, read } = await makeEvent("independent");
      await repository.updateCloudEventProcessing(event.tenantId, event.id, {
        status: "failed", attemptCount: 1, nextRetryAt: new Date(0).toISOString(),
      });
      repository.listExpiringIntegrations = async () => { throw new Error("health check failed"); };
      await expect(runScheduledHealthAndRetrySweep({ repository, enqueueEvent: send }))
        .rejects.toThrow("health check failed");
      expect(queued.map((msg) => msg.eventId)).toEqual([event.id]);
      expect((await read())?.status).toBe("queued");
    });

    it("recovers abandoned work, skips stale snapshots and isolates failed sends", async () => {
      const { repository } = fixtures;
      const pending = await makeEvent("pending");
      const abandoned = await makeEvent("abandoned");
      const exhausted = await makeEvent("exhausted");
      const finished = await makeEvent("finished");
      const queuedEvent = await makeEvent("queued");
      const { tenantId } = pending.event;
      const oldClaim = await repository.claimCloudEventForProcessing(tenantId, abandoned.event.id);
      await repository.updateCloudEventProcessing(tenantId, exhausted.event.id, {
        status: "processing", attemptCount: exhausted.event.maxAttempts,
      });
      await repository.updateCloudEventProcessing(tenantId, queuedEvent.event.id, { status: "queued" });
      const future = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
      expect(await repository.listRetryDueEvents(future(1))).toHaveLength(0);
      expect(await repository.listRetryDueEvents(future(3))).toHaveLength(2);
      const due = await repository.listRetryDueEvents(future(31));
      expect(due).toHaveLength(5);
      // A competing consumer wins between the sweep's read and its conditional write.
      await finished.run();
      repository.listRetryDueEvents = async () => due;
      const result = await runScheduledHealthAndRetrySweep({
        repository,
        enqueueEvent: async (msg) => {
          if (msg.eventId === pending.event.id) throw new Error("queue timeout");
          await send(msg);
        },
      });
      expect(result.requeuedEvents).toBe(2);
      expect(queued.map((m) => m.eventId).sort()).toEqual([abandoned.event.id, queuedEvent.event.id].sort());
      expect((await pending.read())?.status).toBe("pending");
      expect((await finished.read())?.status).toBe("skipped");
      expect((await exhausted.read())?.status).toBe("dead_letter");
      const reclaimed = await repository.claimCloudEventForProcessing(tenantId, abandoned.event.id);
      expect(reclaimed?.attemptCount).toBe(2);
      expect(await repository.updateCloudEventProcessing(tenantId, abandoned.event.id, {
        expected: oldClaim!, status: "processed",
      })).toBeNull();
    });
  });

  it("processes queue batch with deterministic skip, Workers AI triage, OpenAI main analysis, and per-message retry isolation", async () => {
    // 1. Ingest 3 events: echo (deterministic skip), routine comment (Workers AI deflects), urgent buyer inquiry (Workers AI -> OpenAI)
    const echoEvt = await fixtures.repository.ingestCloudEvent({
      tenantId: fixtures.tenants.independentTenantId,
      integrationId: null,
      source: "webhook",
      provider: "facebook_page",
      externalEventId: "mid_echo_skip",
      eventType: "messenger.echo",
      signatureVerified: true,
      occurredAt: "2026-12-08T06:30:00.000Z",
      payload: {},
      normalized: {
        externalAccountId: "fb_page_maria_santos_01",
        externalEventId: "mid_echo_skip",
        eventType: "messenger.echo",
        senderId: "fb_page_maria_santos_01",
        senderName: null,
        text: "Thanks!",
        isEcho: true,
        referralPostId: null,
        referralAdId: null,
        occurredAt: "2026-12-08T06:30:00.000Z",
        rawSnippet: {},
      },
      correlationId: "c-1",
    });

    const commentEvt = await fixtures.repository.ingestCloudEvent({
      tenantId: fixtures.tenants.independentTenantId,
      integrationId: null,
      source: "webhook",
      provider: "facebook_page",
      externalEventId: "cmt_nice_1",
      eventType: "page.comment_created",
      signatureVerified: true,
      occurredAt: "2026-12-08T06:30:00.000Z",
      payload: {},
      normalized: {
        externalAccountId: "fb_page_maria_santos_01",
        externalEventId: "cmt_nice_1",
        eventType: "page.comment_created",
        senderId: "user_2",
        senderName: "Fan",
        text: "Beautiful home!",
        isEcho: false,
        referralPostId: null,
        referralAdId: null,
        occurredAt: "2026-12-08T06:30:00.000Z",
        rawSnippet: {},
      },
      correlationId: "c-2",
    });

    const inquiryEvt = await fixtures.repository.ingestCloudEvent({
      tenantId: fixtures.tenants.independentTenantId,
      integrationId: null,
      source: "webhook",
      provider: "facebook_page",
      externalEventId: "mid_cash_buyer_1",
      eventType: "messenger.message_received",
      signatureVerified: true,
      occurredAt: "2026-12-08T06:30:00.000Z",
      payload: {},
      normalized: {
        externalAccountId: "fb_page_maria_santos_01",
        externalEventId: "mid_cash_buyer_1",
        eventType: "messenger.message_received",
        senderId: "buyer_3",
        senderName: "Dana",
        text: "Cash buyer — can we view Oakwood 3BR tomorrow?",
        isEcho: false,
        referralPostId: "post_oakwood_3br",
        referralAdId: null,
        occurredAt: "2026-12-08T06:30:00.000Z",
        rawSnippet: {},
      },
      correlationId: "c-3",
    });

    const workersRun = vi.fn().mockImplementation(async (_model, inputs) => {
      const userPrompt = String(
        (inputs as { messages: Array<{ content: string }> }).messages[1]?.content ?? "",
      );
      if (userPrompt.includes("Beautiful home!")) {
        return {
          response: JSON.stringify({
            classification: "routine_engagement",
            urgency: "digest",
            confidence: 0.95,
            propertyHint: null,
            summary: "Complimentary comment.",
          }),
        };
      }
      return {
        response: JSON.stringify({
          classification: "high_intent_inquiry",
          urgency: "urgent",
          confidence: 0.97,
          propertyHint: "post_oakwood_3br",
          summary: "Cash buyer requesting tomorrow viewing.",
        }),
      };
    });

    const openAiFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intent: "viewing_request",
                  urgency: "urgent",
                  summary: "Cash buyer wants to view Oakwood 3BR tomorrow.",
                  extractedQuestions: ["Can we view tomorrow?"],
                  matchedPropertyRef: "post_oakwood_3br",
                  suggestedReplyDraft:
                    "Hi Dana! I can check tomorrow's viewing slots for Oakwood 3BR right away.",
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

    const acked: string[] = [];
    const retried: string[] = [];
    const batch: QueueMessageLike<EventQueueMessage>[] = [
      echoEvt.event,
      commentEvt.event,
      inquiryEvt.event,
    ].map((ev) => ({
      id: ev.id,
      attempts: 1,
      body: {
        eventId: ev.id,
        tenantId: ev.tenantId,
        correlationId: ev.correlationId,
      },
      ack: () => acked.push(ev.id),
      retry: () => retried.push(ev.id),
    }));

    const ringMember = vi.fn().mockResolvedValue(undefined);
    await consumeEventQueueBatch(batch, {
      repository: fixtures.repository,
      modelRouter,
      ringMember,
    });

    expect(acked.length).toBe(3);
    expect(retried.length).toBe(0);
    // OpenAI called ONLY ONCE (for the real inquiry; echo skipped deterministically, comment deflected on Workers AI!)
    expect(openAiFetch).toHaveBeenCalledTimes(1);
    expect(workersRun).toHaveBeenCalledTimes(2);

    const savedEcho = await fixtures.repository.getCloudEvent(
      fixtures.tenants.independentTenantId,
      echoEvt.event.id,
    );
    expect(savedEcho?.status).toBe("skipped");

    const savedInquiry = await fixtures.repository.getCloudEvent(
      fixtures.tenants.independentTenantId,
      inquiryEvt.event.id,
    );
    expect(savedInquiry?.status).toBe("processed");
    expect(savedInquiry?.triage?.mainProvider).toBe("openai");
    expect(savedInquiry?.triage?.triageProvider).toBe("cloudflare_workers_ai");
    expect(savedInquiry?.triage?.proactiveCallDecision?.shouldCall).toBe(true);
    // Only the urgent inquiry rings the owner's phone; the echo and the comment do not.
    expect(ringMember).toHaveBeenCalledTimes(1);
    expect(ringMember).toHaveBeenCalledWith({
      tenantId: fixtures.tenants.independentTenantId,
      userId: expect.any(String),
      event: expect.objectContaining({
        id: inquiryEvt.event.id,
        category: "high_intent_inquiry",
        urgency: "urgent",
        summary: "Cash buyer wants to view Oakwood 3BR tomorrow.",
      }),
    });
  });

  it("keeps an event processed when ringing the owner fails", async () => {
    const inquiry = await fixtures.repository.ingestCloudEvent({
      tenantId: fixtures.tenants.independentTenantId,
      integrationId: null,
      source: "webhook",
      provider: "facebook_page",
      externalEventId: "mid_ring_fails",
      eventType: "messenger.message",
      signatureVerified: true,
      occurredAt: "2026-12-08T06:30:00.000Z",
      payload: {},
      normalized: {
        externalAccountId: "fb_page_maria_santos_01",
        externalEventId: "mid_ring_fails",
        eventType: "messenger.message",
        senderId: "fb_user_buyer_9",
        senderName: "Dana",
        text: "Is the Oakwood 3BR available? I can pay cash and view tomorrow.",
        isEcho: false,
        referralPostId: null,
        referralAdId: null,
        occurredAt: "2026-12-08T06:30:00.000Z",
        rawSnippet: {},
      },
    });
    const modelRouter = new HybridModelRouter({
      openAiApiKey: "sk-test",
      workersAi: {
        run: vi.fn().mockResolvedValue({
          response: JSON.stringify({
            classification: "high_intent_inquiry",
            urgency: "urgent",
            confidence: 0.97,
            propertyHint: null,
            summary: "Cash buyer requesting a viewing.",
          }),
        }),
      } satisfies WorkersAiBinding,
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    intent: "viewing_request",
                    urgency: "urgent",
                    summary: "Cash buyer wants a viewing.",
                    extractedQuestions: [],
                    matchedPropertyRef: null,
                    suggestedReplyDraft: null,
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 40 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ) as unknown as typeof fetch,
    });
    const acked: string[] = [];
    const failingRing = vi.fn().mockRejectedValue(new Error("web app down"));
    await consumeEventQueueBatch(
      [
        {
          id: inquiry.event.id,
          attempts: 1,
          body: { eventId: inquiry.event.id, tenantId: inquiry.event.tenantId, correlationId: null },
          ack: () => acked.push(inquiry.event.id),
          retry: () => {},
        },
      ],
      { repository: fixtures.repository, modelRouter, ringMember: failingRing },
    );
    expect(failingRing).toHaveBeenCalledTimes(1);
    expect(acked).toEqual([inquiry.event.id]);
    const saved = await fixtures.repository.getCloudEvent(fixtures.tenants.independentTenantId, inquiry.event.id);
    expect(saved?.status).toBe("processed");
  });

  it("supports replaying a dead-lettered cloud event via POST /v1/tenants/:tenantId/events/:eventId/replay", async () => {
    const failedEvt = await fixtures.repository.ingestCloudEvent({
      tenantId: fixtures.tenants.independentTenantId,
      integrationId: null,
      source: "webhook",
      provider: "facebook_page",
      externalEventId: "mid_dlq_1",
      eventType: "messenger.message_received",
      signatureVerified: true,
      occurredAt: "2026-12-08T06:30:00.000Z",
      payload: {},
      normalized: {
        externalAccountId: "fb_page_maria_santos_01",
        externalEventId: "mid_dlq_1",
        eventType: "messenger.message_received",
        senderId: "buyer_dlq",
        senderName: "DLQ Buyer",
        text: "Still available?",
        isEcho: false,
        referralPostId: null,
        referralAdId: null,
        occurredAt: "2026-12-08T06:30:00.000Z",
        rawSnippet: {},
      },
      correlationId: "c-dlq",
    });

    await fixtures.repository.updateCloudEventProcessing(
      fixtures.tenants.independentTenantId,
      failedEvt.event.id,
      { status: "dead_letter", attemptCount: 5, lastError: "Upstream outage" },
    );

    const replayRes = await app.request(
      `/v1/tenants/${fixtures.tenants.independentTenantId}/events/${failedEvt.event.id}/replay`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-maria" },
      },
    );
    expect(replayRes.status).toBe(200);
    expect(queued.some((m) => m.eventId === failedEvt.event.id)).toBe(true);

    const auditLogs = await fixtures.repository.listAuditLogs(
      fixtures.tenants.independentTenantId,
    );
    expect(auditLogs[0]?.action).toBe("event.replayed");
  });
});
