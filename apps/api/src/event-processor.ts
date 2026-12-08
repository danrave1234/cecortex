import {
  evaluateDeterministicEventFilter,
  evaluateProactiveCallDecision,
  evaluateQuotaStatus,
  toUtcBillingMonth,
  type EventTriageRecord,
} from "@cecortex/domain";
import {
  isRetryableAiError,
  type HybridModelRouter,
} from "@cecortex/ai";
import { RepositoryError, type FoundationRepository } from "@cecortex/db";

export interface EventQueueMessage {
  eventId: string;
  tenantId: string;
  correlationId: string | null;
}

export type ProcessEventOutcome =
  | "processed"
  | "skipped"
  | "already_settled"
  | "retry_scheduled"
  | "dead_letter";

export interface ProcessEventResult {
  outcome: ProcessEventOutcome;
  retryDelaySeconds?: number;
  error?: string;
}

export async function processCloudEventById(input: {
  eventId: string;
  tenantId: string;
  attemptNumber: number;
  repository: FoundationRepository;
  modelRouter: HybridModelRouter;
}): Promise<ProcessEventResult> {
  const { eventId, tenantId, repository, modelRouter } = input;
  const startedAt = Date.now();

  // Atomically claim event (pending/queued/failed -> processing) so concurrent
  // queue deliveries or cron sweeps never execute AI twice for the same event.
  const event = await repository.claimCloudEventForProcessing(
    tenantId,
    eventId,
    input.attemptNumber,
  );
  if (!event) {
    return { outcome: "already_settled" };
  }

  const tenant = await repository.getTenantById(tenantId);
  if (!tenant || tenant.status !== "active") {
    await repository.updateCloudEventProcessing(tenantId, eventId, {
      status: "skipped",
      processedAt: new Date().toISOString(),
      lastError: "Tenant workspace is inactive.",
    });
    return { outcome: "skipped" };
  }

  const nextAttempt = event.attemptCount;

  try {
    // Stage 1: Deterministic noise/echo/receipt filter ($0 AI cost)
    const deterministic = evaluateDeterministicEventFilter(event.normalized);
    if (deterministic.skipAi) {
      const triage: EventTriageRecord = {
        classification: deterministic.classification ?? "routine_engagement",
        urgency: deterministic.urgency ?? "digest",
        confidence: 1,
        summary: `Skipped deterministically (${deterministic.reason ?? "filtered"}).`,
        propertyHint: event.normalized.referralPostId,
        extractedQuestions: [],
        suggestedReplyDraft: null,
        triageProvider: "deterministic",
        triageModel: "rules-v1",
        mainProvider: null,
        mainModel: null,
        usedFallback: false,
        proactiveCallDecision: null,
      };

      await repository.updateCloudEventProcessing(tenantId, eventId, {
        status: "skipped",
        attemptCount: nextAttempt,
        processedAt: new Date().toISOString(),
        triage,
        lastError: null,
      });

      await repository.appendEventProcessingAttempt({
        tenantId,
        eventId,
        attemptNumber: nextAttempt,
        stage: "deterministic_rules",
        outcome: "skipped",
        aiProvider: "deterministic",
        aiModel: "rules-v1",
        durationMs: Math.max(0, Date.now() - startedAt),
        errorMessage: null,
        details: { reason: deterministic.reason ?? "filtered" },
      });

      return { outcome: "skipped" };
    }

    // Load tenant AI routing, quota, and assistant identity
    const [routing, quota, rollup, members] = await Promise.all([
      repository.getAiRoutingSettings(tenantId),
      repository.getTenantQuota(tenantId),
      repository.getMonthlyUsageRollup(tenantId, toUtcBillingMonth()),
      repository.listTenantMembers(tenantId),
    ]);

    const quotaEvaluation = quota ? evaluateQuotaStatus(quota, rollup) : null;
    const ownerMember =
      members.find((m) => m.role === "owner" && m.status === "active") ??
      members.find((m) => m.status === "active") ??
      null;

    // Stage 2: Cloudflare Workers AI edge triage (deflects routine engagement/spam)
    const triageStart = Date.now();
    const triageOut = await modelRouter.triageNormalizedEvent(
      event.normalized,
      routing,
      quotaEvaluation,
    );

    if (triageOut.usage) {
      await repository.recordUsage(tenantId, null, {
        category: "ai_tokens",
        provider: triageOut.usage.provider,
        model: triageOut.usage.model,
        quantity: triageOut.usage.totalTokens,
        inputTokens: triageOut.usage.inputTokens,
        outputTokens: triageOut.usage.outputTokens,
        estimatedCostUsdMicros: triageOut.usage.estimatedCostUsdMicros,
        idempotencyKey: `event:${eventId}:triage`,
        correlationId: event.correlationId,
        metadata: { stage: "edge_triage_ai" },
      });
    }

    await repository.appendEventProcessingAttempt({
      tenantId,
      eventId,
      attemptNumber: nextAttempt,
      stage: "edge_triage_ai",
      outcome: "succeeded",
      aiProvider: triageOut.providerUsed,
      aiModel: triageOut.modelUsed,
      durationMs: Math.max(0, Date.now() - triageStart),
      errorMessage: null,
      details: {
        classification: triageOut.classification,
        urgency: triageOut.urgency,
        needsMainAiAnalysis: triageOut.needsMainAiAnalysis,
      },
    });

    if (!triageOut.needsMainAiAnalysis) {
      const triageRecord: EventTriageRecord = {
        classification: triageOut.classification,
        urgency: triageOut.urgency,
        confidence: triageOut.confidence,
        summary: triageOut.summary,
        propertyHint: triageOut.propertyHint,
        extractedQuestions: [],
        suggestedReplyDraft: null,
        triageProvider: triageOut.providerUsed,
        triageModel: triageOut.modelUsed,
        mainProvider: null,
        mainModel: null,
        usedFallback: false,
        proactiveCallDecision: null,
      };

      await repository.updateCloudEventProcessing(tenantId, eventId, {
        status: "processed",
        attemptCount: nextAttempt,
        processedAt: new Date().toISOString(),
        triage: triageRecord,
        lastError: null,
      });

      if (event.integrationId) {
        await repository.updateIntegrationHealth(event.integrationId, {
          status: "active",
          consecutiveFailures: 0,
          lastErrorMessage: null,
        });
      }

      return { outcome: "processed" };
    }

    // Stage 3: Primary OpenAI reasoning & grounded reply draft (with Workers AI fallback)
    const overview = ownerMember
      ? await repository.getTenantOverview(tenantId, ownerMember.userId)
      : null;

    const mainStart = Date.now();
    const analysis = await modelRouter.analyzeInquiry({
      normalized: event.normalized,
      triage: triageOut,
      assistantName: overview?.assistant.assistantName ?? "Cece",
      communicationStyle:
        overview?.assistant.communicationStyle ?? "concise_professional",
      routing,
      quotaEvaluation,
    });

    await repository.recordUsage(tenantId, null, {
      category: "ai_tokens",
      provider: analysis.usage.provider,
      model: analysis.usage.model,
      quantity: analysis.usage.totalTokens,
      inputTokens: analysis.usage.inputTokens,
      outputTokens: analysis.usage.outputTokens,
      estimatedCostUsdMicros: analysis.usage.estimatedCostUsdMicros,
      idempotencyKey: `event:${eventId}:main`,
      correlationId: event.correlationId,
      metadata: {
        stage: "main_ai_analysis",
        usedFallback: analysis.usedFallback,
      },
    });

    await repository.appendEventProcessingAttempt({
      tenantId,
      eventId,
      attemptNumber: nextAttempt,
      stage: "main_ai_analysis",
      outcome: "succeeded",
      aiProvider: analysis.providerUsed,
      aiModel: analysis.modelUsed,
      durationMs: Math.max(0, Date.now() - mainStart),
      errorMessage: null,
      details: {
        intent: analysis.intent,
        urgency: analysis.urgency,
        usedFallback: analysis.usedFallback,
      },
    });

    // Evaluate proactive voice call policy for the responsible owner/agent
    let callDecision = null;
    if (ownerMember) {
      const prefs = await repository.getUserDeliveryPreferences(
        tenantId,
        ownerMember.userId,
      );
      callDecision = evaluateProactiveCallDecision(
        {
          category: triageOut.classification,
          urgency: analysis.urgency,
          occurredAt: event.occurredAt,
        },
        prefs,
      );
    }

    const triageRecord: EventTriageRecord = {
      classification: triageOut.classification,
      urgency: analysis.urgency,
      confidence: triageOut.confidence,
      summary: analysis.summary,
      propertyHint: analysis.matchedPropertyRef ?? triageOut.propertyHint,
      extractedQuestions: analysis.extractedQuestions,
      suggestedReplyDraft: analysis.suggestedReplyDraft,
      triageProvider: triageOut.providerUsed,
      triageModel: triageOut.modelUsed,
      mainProvider: analysis.providerUsed,
      mainModel: analysis.modelUsed,
      usedFallback: analysis.usedFallback,
      proactiveCallDecision: callDecision,
    };

    await repository.updateCloudEventProcessing(tenantId, eventId, {
      status: "processed",
      attemptCount: nextAttempt,
      processedAt: new Date().toISOString(),
      triage: triageRecord,
      lastError: null,
    });

    if (event.integrationId) {
      await repository.updateIntegrationHealth(event.integrationId, {
        status: "active",
        consecutiveFailures: 0,
        lastErrorMessage: null,
      });
    }

    return { outcome: "processed" };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown event processing error";
    const retryable =
      error instanceof RepositoryError
        ? error.retryable
        : isRetryableAiError(error);
    const shouldDeadLetter = !retryable || nextAttempt >= event.maxAttempts;
    const retryDelaySeconds = Math.min(30 * 2 ** nextAttempt, 3600);
    const nextRetryAt = shouldDeadLetter
      ? null
      : new Date(Date.now() + retryDelaySeconds * 1000).toISOString();

    await repository.updateCloudEventProcessing(tenantId, eventId, {
      status: shouldDeadLetter ? "dead_letter" : "failed",
      attemptCount: nextAttempt,
      nextRetryAt,
      lastError: errorMessage,
    });

    await repository.appendEventProcessingAttempt({
      tenantId,
      eventId,
      attemptNumber: nextAttempt,
      stage: "main_ai_analysis",
      outcome: shouldDeadLetter ? "dead_lettered" : "retry_scheduled",
      aiProvider: null,
      aiModel: null,
      durationMs: Math.max(0, Date.now() - startedAt),
      errorMessage,
      details: { retryable, retryDelaySeconds: shouldDeadLetter ? null : retryDelaySeconds },
    });

    if (event.integrationId) {
      const integration = await repository.getIntegrationById(
        tenantId,
        event.integrationId,
      );
      if (integration) {
        const failures = integration.consecutiveFailures + 1;
        await repository.updateIntegrationHealth(integration.id, {
          consecutiveFailures: failures,
          status: failures >= 3 ? "degraded" : integration.status,
          lastErrorMessage: errorMessage,
        });
      }
    }

    return {
      outcome: shouldDeadLetter ? "dead_letter" : "retry_scheduled",
      retryDelaySeconds: shouldDeadLetter ? undefined : retryDelaySeconds,
      error: errorMessage,
    };
  }
}

export interface QueueMessageLike<T> {
  readonly id: string;
  readonly body: T;
  readonly attempts: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

/**
 * Cloudflare Queues batch consumer: isolates every message in its own try/catch
 * and explicitly calls ack() or retry() so one bad event never retries a batch.
 */
export async function consumeEventQueueBatch(
  messages: readonly QueueMessageLike<EventQueueMessage>[],
  deps: {
    repository: FoundationRepository;
    modelRouter: HybridModelRouter;
  },
): Promise<void> {
  for (const msg of messages) {
    try {
      const result = await processCloudEventById({
        eventId: msg.body.eventId,
        tenantId: msg.body.tenantId,
        attemptNumber: msg.attempts,
        repository: deps.repository,
        modelRouter: deps.modelRouter,
      });

      if (result.outcome === "retry_scheduled") {
        msg.retry({ delaySeconds: result.retryDelaySeconds ?? 60 });
      } else {
        msg.ack();
      }
    } catch (error) {
      const delaySeconds = Math.min(30 * 2 ** msg.attempts, 3600);
      console.error(
        JSON.stringify({
          level: "error",
          queueMessageId: msg.id,
          eventId: msg.body?.eventId,
          message:
            error instanceof Error
              ? error.message
              : "Unexpected queue consumer failure",
        }),
      );
      msg.retry({ delaySeconds });
    }
  }
}

/**
 * Scheduled maintenance sweep: marks expiring integration tokens as degraded
 * and re-enqueues retry-due failed events.
 */
export async function runScheduledHealthAndRetrySweep(deps: {
  repository: FoundationRepository;
  enqueueEvent: (msg: EventQueueMessage) => Promise<void>;
}): Promise<{ expiringIntegrations: number; requeuedEvents: number }> {
  const expiring = await deps.repository.listExpiringIntegrations(48);
  for (const integration of expiring) {
    if (integration.status === "active") {
      await deps.repository.updateIntegrationHealth(integration.id, {
        status: "degraded",
        lastErrorMessage: "Integration OAuth token expires within 48 hours.",
      });
    }
  }

  const dueEvents = await deps.repository.listRetryDueEvents(
    new Date().toISOString(),
    25,
  );
  for (const event of dueEvents) {
    await deps.repository.updateCloudEventProcessing(event.tenantId, event.id, {
      status: "queued",
      nextRetryAt: null,
    });
    await deps.enqueueEvent({
      eventId: event.id,
      tenantId: event.tenantId,
      correlationId: event.correlationId,
    });
  }

  return {
    expiringIntegrations: expiring.length,
    requeuedEvents: dueEvents.length,
  };
}
