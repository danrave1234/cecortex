import {
  evaluateDeterministicEventFilter,
  evaluateProactiveCallDecision,
  evaluateQuotaStatus,
  toUtcBillingMonth,
  type CloudEvent,
  type EventTriageRecord,
} from "@cecortex/domain";
import {
  AiProviderError,
  isRetryableAiError,
  QuotaHardStopError,
  type HybridModelRouter,
} from "@cecortex/ai";
import { RepositoryError, type FoundationRepository } from "@cecortex/db";

export interface EventQueueMessage {
  eventId: string;
  tenantId: string;
  correlationId: string | null;
}

/** A retried webhook or a sweep may be the first code to finish recording this receipt. */
export async function recordWebhookReceipt(repository: FoundationRepository, event: CloudEvent) {
  await repository.recordUsage(event.tenantId, null, {
    category: "webhook_events",
    provider: event.provider,
    quantity: 1,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUsdMicros: 0,
    occurredAt: event.receivedAt,
    idempotencyKey: `event:${event.id}:ingest`,
    correlationId: event.correlationId,
    metadata: {},
  });
}

/**
 * Reserve the row before sending. Never mark it queued after send: a fast consumer may
 * already have finished. Only release our own reservation if the send fails.
 */
export async function enqueueCloudEvent(
  repository: FoundationRepository,
  event: CloudEvent,
  send: (message: EventQueueMessage) => Promise<void>,
  correlationId = event.correlationId,
): Promise<boolean> {
  const queued = await repository.updateCloudEventProcessing(event.tenantId, event.id, {
    expected: event,
    status: "queued",
    nextRetryAt: null,
  });
  if (!queued) return false;
  try {
    await send({ eventId: event.id, tenantId: event.tenantId, correlationId });
    return true;
  } catch (error) {
    await repository.updateCloudEventProcessing(event.tenantId, event.id, {
      expected: queued,
      status: "pending",
    });
    throw error;
  }
}

export type ProcessEventOutcome =
  | "processed"
  | "skipped"
  | "already_settled"
  | "retry_scheduled"
  | "dead_letter";

/**
 * Rings the member when an event qualifies for a call: the web app's /api/calls/event, which
 * checks the member's call preferences again (with its cooldown) and rings their phones.
 */
export type RingMemberForEvent = (input: {
  tenantId: string;
  userId: string;
  event: { id: string; category: string; urgency: "digest" | "important" | "urgent"; summary: string; occurredAt?: string };
}) => Promise<void>;

export interface ProcessEventResult {
  outcome: ProcessEventOutcome;
  retryDelaySeconds?: number;
  error?: string;
}

/**
 * The error text kept on an event, which the workspace's own users can read. A provider's
 * error body or a database message can carry prompt text, keys in URLs or schema details,
 * so only a fixed description is stored and the full error goes to the server log.
 */
function describeProcessingError(error: unknown): string {
  if (error instanceof QuotaHardStopError) {
    return "The workspace has reached its usage limit.";
  }
  if (error instanceof AiProviderError) {
    return error.statusCode === null
      ? `The ${error.provider} request could not be completed.`
      : `The ${error.provider} request failed with status ${error.statusCode}.`;
  }
  if (error instanceof RepositoryError) {
    return `A storage error occurred (${error.code}).`;
  }
  return "Event processing failed.";
}

export async function processCloudEventById(input: {
  eventId: string;
  tenantId: string;
  repository: FoundationRepository;
  modelRouter: HybridModelRouter;
  ringMember?: RingMemberForEvent;
}): Promise<ProcessEventResult> {
  const { eventId, tenantId, repository, modelRouter } = input;
  const startedAt = Date.now();

  // Only one competing delivery can claim this version of the event.
  const event = await repository.claimCloudEventForProcessing(tenantId, eventId);
  if (!event) {
    return { outcome: "already_settled" };
  }

  const nextAttempt = event.attemptCount;

  try {
    const tenant = await repository.getTenantById(tenantId);
    if (!tenant || tenant.status !== "active") {
      const skipped = await repository.updateCloudEventProcessing(tenantId, eventId, {
        expected: event,
        status: "skipped",
        processedAt: new Date().toISOString(),
        lastError: "Tenant workspace is inactive.",
      });
      return { outcome: skipped ? "skipped" : "already_settled" };
    }

    // A new run can spend tokens again, so it needs its own usage id.
    const runId = crypto.randomUUID();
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

      const skipped = await repository.updateCloudEventProcessing(tenantId, eventId, {
        expected: event,
        status: "skipped",
        attemptCount: nextAttempt,
        processedAt: new Date().toISOString(),
        triage,
        lastError: null,
      });
      if (!skipped) return { outcome: "already_settled" };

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

    // No quota row means no limit was ever set for this workspace. Model calls run on the platform's
    // own keys, so that is treated as "not allowed" rather than "unlimited".
    if (!quota) {
      throw new QuotaHardStopError("No usage quota is set for this workspace.");
    }
    const quotaEvaluation = evaluateQuotaStatus(quota, rollup);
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
        idempotencyKey: `event:${eventId}:${runId}:triage`,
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

      const processed = await repository.updateCloudEventProcessing(tenantId, eventId, {
        expected: event,
        status: "processed",
        attemptCount: nextAttempt,
        processedAt: new Date().toISOString(),
        triage: triageRecord,
        lastError: null,
      });
      if (!processed) return { outcome: "already_settled" };

      if (event.integrationId) {
        await repository.updateIntegrationHealth(tenantId, event.integrationId, {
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
      // Read again: the triage call above, and other events running at the same time, have used some of the allowance.
      quotaEvaluation: evaluateQuotaStatus(
        quota,
        await repository.getMonthlyUsageRollup(tenantId, toUtcBillingMonth()),
      ),
    });

    await repository.recordUsage(tenantId, null, {
      category: "ai_tokens",
      provider: analysis.usage.provider,
      model: analysis.usage.model,
      quantity: analysis.usage.totalTokens,
      inputTokens: analysis.usage.inputTokens,
      outputTokens: analysis.usage.outputTokens,
      estimatedCostUsdMicros: analysis.usage.estimatedCostUsdMicros,
      idempotencyKey: `event:${eventId}:${runId}:main`,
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

    const processed = await repository.updateCloudEventProcessing(tenantId, eventId, {
      expected: event,
      status: "processed",
      attemptCount: nextAttempt,
      processedAt: new Date().toISOString(),
      triage: triageRecord,
      lastError: null,
    });
    if (!processed) return { outcome: "already_settled" };

    // A failed ring must not fail the event: the triage is saved and the news is in the inbox.
    if (callDecision?.shouldCall && ownerMember && input.ringMember) {
      try {
        await input.ringMember({
          tenantId,
          userId: ownerMember.userId,
          event: {
            id: eventId,
            category: triageOut.classification,
            urgency: analysis.urgency,
            summary: analysis.summary,
            occurredAt: event.occurredAt,
          },
        });
      } catch (error) {
        console.error(
          JSON.stringify({
            level: "error",
            eventId,
            tenantId,
            message: error instanceof Error ? error.message : "Ringing the member failed",
          }),
        );
      }
    }

    if (event.integrationId) {
      await repository.updateIntegrationHealth(tenantId, event.integrationId, {
        status: "active",
        consecutiveFailures: 0,
        lastErrorMessage: null,
      });
    }

    return { outcome: "processed" };
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        eventId,
        tenantId,
        message: error instanceof Error ? error.message : "Unknown event processing error",
      }),
    );
    const errorMessage = describeProcessingError(error);
    const retryable =
      error instanceof RepositoryError
        ? error.retryable
        : isRetryableAiError(error);
    const shouldDeadLetter = !retryable || nextAttempt >= event.maxAttempts;
    const retryDelaySeconds = Math.min(30 * 2 ** nextAttempt, 3600);
    const nextRetryAt = shouldDeadLetter
      ? null
      : new Date(Date.now() + retryDelaySeconds * 1000).toISOString();

    const failed = await repository.updateCloudEventProcessing(tenantId, eventId, {
      expected: event,
      status: shouldDeadLetter ? "dead_letter" : "failed",
      attemptCount: nextAttempt,
      nextRetryAt,
      lastError: errorMessage,
    });
    if (!failed) return { outcome: "already_settled" };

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
        await repository.updateIntegrationHealth(tenantId, integration.id, {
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
    ringMember?: RingMemberForEvent;
  },
): Promise<void> {
  for (const msg of messages) {
    try {
      const result = await processCloudEventById({
        eventId: msg.body.eventId,
        tenantId: msg.body.tenantId,
        repository: deps.repository,
        modelRouter: deps.modelRouter,
        ringMember: deps.ringMember,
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
 * and recovers retry-due failures, interrupted sends and abandoned workers.
 */
export async function runScheduledHealthAndRetrySweep(deps: {
  repository: FoundationRepository;
  enqueueEvent: (msg: EventQueueMessage) => Promise<void>;
}): Promise<{ expiringIntegrations: number; requeuedEvents: number }> {
  const dueEvents = await deps.repository.listRetryDueEvents(
    new Date().toISOString(),
    25,
  );
  let requeuedEvents = 0;
  for (const event of dueEvents) {
    try {
      if (event.attemptCount >= event.maxAttempts) {
        await deps.repository.updateCloudEventProcessing(event.tenantId, event.id, {
          expected: event,
          status: "dead_letter",
          nextRetryAt: null,
          lastError: "Event processing exhausted its retry limit.",
        });
        continue;
      }
      if (event.status === "pending" && event.source === "webhook" && event.attemptCount === 0) {
        await recordWebhookReceipt(deps.repository, event);
      }
      if (await enqueueCloudEvent(deps.repository, event, deps.enqueueEvent)) {
        requeuedEvents++;
      }
    } catch {
      // One unavailable message must not block the rest of the batch.
      console.error(JSON.stringify({ level: "error", event: "event_requeue_failed", eventId: event.id }));
    }
  }

  // An unrelated integration health failure must not prevent event recovery.
  const expiring = await deps.repository.listExpiringIntegrations(48);
  for (const integration of expiring) {
    if (integration.status === "active") {
      await deps.repository.updateIntegrationHealth(integration.tenantId, integration.id, {
        status: "degraded",
        lastErrorMessage: "Integration OAuth token expires within 48 hours.",
      });
    }
  }

  return {
    expiringIntegrations: expiring.length,
    requeuedEvents,
  };
}
