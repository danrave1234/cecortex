import { describe, expect, it, vi } from "vitest";
import {
  HybridModelRouter,
  QuotaHardStopError,
  type WorkersAiBinding,
} from "../src/index.js";

const ROUTING = {
  tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  triageProvider: "cloudflare_workers_ai" as const,
  triageModel: "@cf/meta/llama-3.1-8b-instruct",
  mainProvider: "openai" as const,
  mainModel: "gpt-4.1-mini",
  reasoningModel: "gpt-4.1",
  embeddingProvider: "cloudflare_workers_ai" as const,
  embeddingModel: "@cf/baai/bge-base-en-v1.5",
  enableWorkersAiFallback: true,
  escalateToReasoningOnUrgent: false,
};

const SAMPLE_INQUIRY = {
  externalAccountId: "fb_page_1",
  externalEventId: "mid_1",
  eventType: "messenger.message_received",
  senderId: "psid_buyer",
  senderName: "Alex",
  text: "Is the Oakwood 3BR still available for cash viewing tomorrow?",
  isEcho: false,
  referralPostId: "post_oakwood_3br",
  referralAdId: null,
  occurredAt: "2026-12-08T06:30:00.000Z",
  rawSnippet: {},
};

describe("@cecortex/ai Hybrid Cloudflare Workers AI + OpenAI Model Router", () => {
  it("deflects routine engagement/spam on Cloudflare Workers AI with zero OpenAI calls", async () => {
    const workersRun = vi.fn().mockResolvedValue({
      response: JSON.stringify({
        classification: "routine_engagement",
        urgency: "digest",
        confidence: 0.94,
        propertyHint: null,
        summary: "Generic complimentary comment on listing photo.",
      }),
    });
    const openAiFetch = vi.fn();

    const router = new HybridModelRouter({
      openAiApiKey: "sk-test",
      workersAi: { run: workersRun } satisfies WorkersAiBinding,
      fetchImpl: openAiFetch as unknown as typeof fetch,
    });

    const triage = await router.triageNormalizedEvent(
      { ...SAMPLE_INQUIRY, text: "Nice house!!" },
      ROUTING,
    );

    expect(triage.providerUsed).toBe("cloudflare_workers_ai");
    expect(triage.needsMainAiAnalysis).toBe(false);
    expect(workersRun).toHaveBeenCalledTimes(1);
    expect(openAiFetch).not.toHaveBeenCalled();
  });

  it("routes substantive inquiries to OpenAI gpt-4.1-mini (or gpt-4.1 when urgent escalation is enabled)", async () => {
    const openAiFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intent: "viewing_request",
                  urgency: "urgent",
                  summary: "Cash buyer asking to view Oakwood 3BR tomorrow.",
                  extractedQuestions: ["Is Oakwood 3BR still available?"],
                  matchedPropertyRef: "post_oakwood_3br",
                  suggestedReplyDraft:
                    "Hi! Let me confirm the current availability for Oakwood 3BR and propose viewing times for tomorrow.",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 420, completion_tokens: 110 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const router = new HybridModelRouter({
      openAiApiKey: "sk-test",
      fetchImpl: openAiFetch as unknown as typeof fetch,
    });

    const analysis = await router.analyzeInquiry({
      normalized: SAMPLE_INQUIRY,
      triage: {
        classification: "high_intent_inquiry",
        urgency: "urgent",
        confidence: 0.95,
        needsMainAiAnalysis: true,
        propertyHint: "post_oakwood_3br",
        summary: "Cash buyer viewing request.",
        usage: null,
        providerUsed: "cloudflare_workers_ai",
        modelUsed: "@cf/meta/llama-3.1-8b-instruct",
      },
      assistantName: "Cece",
      communicationStyle: "warm_consultative",
      routing: { ...ROUTING, escalateToReasoningOnUrgent: true },
    });

    expect(analysis.providerUsed).toBe("openai");
    expect(analysis.modelUsed).toBe("gpt-4.1");
    expect(analysis.usedFallback).toBe(false);
    expect(analysis.usage.totalTokens).toBe(530);
    expect(analysis.usage.estimatedCostUsdMicros).toBeGreaterThan(0);
  });

  it("automatically fails over from OpenAI 503 to Cloudflare Workers AI when enabled", async () => {
    const openAiFetch = vi
      .fn()
      .mockResolvedValue(new Response("Service Unavailable", { status: 503 }));
    const workersRun = vi.fn().mockResolvedValue({
      response: JSON.stringify({
        intent: "viewing_request",
        urgency: "urgent",
        summary: "Fallback analysis: cash buyer asking about Oakwood 3BR.",
        extractedQuestions: ["Availability tomorrow?"],
        matchedPropertyRef: "post_oakwood_3br",
        suggestedReplyDraft: "Thank you for inquiring about Oakwood 3BR!",
      }),
    });

    const router = new HybridModelRouter({
      openAiApiKey: "sk-test",
      workersAi: { run: workersRun },
      fetchImpl: openAiFetch as unknown as typeof fetch,
    });

    const analysis = await router.analyzeInquiry({
      normalized: SAMPLE_INQUIRY,
      triage: {
        classification: "high_intent_inquiry",
        urgency: "urgent",
        confidence: 0.9,
        needsMainAiAnalysis: true,
        propertyHint: "post_oakwood_3br",
        summary: "Viewing inquiry",
        usage: null,
        providerUsed: "cloudflare_workers_ai",
        modelUsed: "@cf/meta/llama-3.1-8b-instruct",
      },
      assistantName: "Cece",
      communicationStyle: "concise_professional",
      routing: ROUTING,
    });

    expect(analysis.providerUsed).toBe("cloudflare_workers_ai");
    expect(analysis.usedFallback).toBe(true);
    expect(workersRun).toHaveBeenCalledTimes(1);
  });

  it("blocks paid analysis when tenant quota is hard-stopped and supports Workers AI embeddings", async () => {
    const workersRun = vi.fn().mockResolvedValue({
      data: [[0.1, 0.2, 0.3]],
    });
    const router = new HybridModelRouter({
      openAiApiKey: "sk-test",
      workersAi: { run: workersRun },
    });

    await expect(
      router.analyzeInquiry({
        normalized: SAMPLE_INQUIRY,
        triage: {
          classification: "high_intent_inquiry",
          urgency: "urgent",
          confidence: 0.9,
          needsMainAiAnalysis: true,
          propertyHint: null,
          summary: "Inquiry",
          usage: null,
          providerUsed: "cloudflare_workers_ai",
          modelUsed: "@cf/meta/llama-3.1-8b-instruct",
        },
        assistantName: "Cece",
        communicationStyle: "concise_professional",
        routing: ROUTING,
        quotaEvaluation: {
          billingMonth: "2026-12-01",
          overallStatus: "exceeded",
          hardStopped: true,
          metrics: {
            aiTokens: { used: 1000, limit: 1000, utilizationPercent: 100, status: "exceeded" },
            voiceCallSeconds: { used: 0, limit: 3600, utilizationPercent: 0, status: "ok" },
            webhookEvents: { used: 0, limit: 50000, utilizationPercent: 0, status: "ok" },
            budgetUsdMicros: { used: 0, limit: 25000000, utilizationPercent: 0, status: "ok" },
          },
        },
      }),
    ).rejects.toBeInstanceOf(QuotaHardStopError);

    const emb = await router.embedTexts(["Oakwood 3BR condo"], ROUTING);
    expect(emb.providerUsed).toBe("cloudflare_workers_ai");
    expect(emb.vectors).toEqual([[0.1, 0.2, 0.3]]);
  });
});
