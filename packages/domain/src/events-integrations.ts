import { z } from "zod";
import {
  EventUrgencySchema,
  type EventUrgency,
  type ProactiveCallDecision,
} from "./proactive-call-policy.js";

export const INTEGRATION_PROVIDERS = [
  "facebook_page",
  "instagram_professional",
  "custom_webhook",
] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];
export const IntegrationProviderSchema = z.enum(INTEGRATION_PROVIDERS);

export const INTEGRATION_STATUSES = [
  "active",
  "degraded",
  "expired",
  "disconnected",
] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];
export const IntegrationStatusSchema = z.enum(INTEGRATION_STATUSES);

export const EVENT_SOURCES = [
  "webhook",
  "scheduled_sync",
  "internal",
  "reminder",
] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];
export const EventSourceSchema = z.enum(EVENT_SOURCES);

export const CLOUD_EVENT_STATUSES = [
  "pending",
  "queued",
  "processing",
  "processed",
  "skipped",
  "failed",
  "dead_letter",
] as const;
export type CloudEventStatus = (typeof CLOUD_EVENT_STATUSES)[number];
export const CloudEventStatusSchema = z.enum(CLOUD_EVENT_STATUSES);

export const EVENT_CLASSIFICATIONS = [
  "high_intent_inquiry",
  "general_inquiry",
  "appointment_change",
  "time_sensitive_issue",
  "routine_engagement",
  "spam_or_noise",
] as const;
export type EventClassification = (typeof EVENT_CLASSIFICATIONS)[number];
export const EventClassificationSchema = z.enum(EVENT_CLASSIFICATIONS);

export const TenantIntegrationSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  provider: IntegrationProviderSchema,
  externalAccountId: z.string().trim().min(1).max(160),
  displayName: z.string().trim().min(1).max(120),
  status: IntegrationStatusSchema,
  webhookSecretRef: z.string().trim().min(1).max(120).nullable(),
  scopes: z.array(z.string().trim().min(1).max(80)),
  tokenExpiresAt: z.string().datetime().nullable(),
  syncIntervalMinutes: z.number().int().min(5).max(1440),
  lastWebhookAt: z.string().datetime().nullable(),
  lastSyncAt: z.string().datetime().nullable(),
  lastSyncStatus: z.enum(["ok", "partial", "failed"]).nullable(),
  consecutiveFailures: z.number().int().nonnegative(),
  lastErrorMessage: z.string().nullable(),
  metadata: z.record(z.unknown()),
  createdBy: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type TenantIntegration = z.infer<typeof TenantIntegrationSchema>;

export const CreateIntegrationInputSchema = z.object({
  provider: IntegrationProviderSchema,
  externalAccountId: z.string().trim().min(1).max(160),
  displayName: z.string().trim().min(1).max(120),
  webhookSecretRef: z.string().trim().min(1).max(120).nullable().optional(),
  scopes: z.array(z.string().trim().min(1).max(80)).default([]),
  tokenExpiresAt: z.string().datetime().nullable().optional(),
  syncIntervalMinutes: z.number().int().min(5).max(1440).default(60),
  metadata: z.record(z.unknown()).default({}),
});
export type CreateIntegrationInput = z.infer<
  typeof CreateIntegrationInputSchema
>;

export interface NormalizedCloudEvent {
  externalAccountId: string;
  externalEventId: string;
  eventType: string;
  senderId: string | null;
  senderName: string | null;
  text: string | null;
  isEcho: boolean;
  referralPostId: string | null;
  referralAdId: string | null;
  occurredAt: string;
  rawSnippet: Record<string, unknown>;
}

export interface EventTriageRecord {
  classification: EventClassification;
  urgency: EventUrgency;
  confidence: number;
  summary: string;
  propertyHint: string | null;
  extractedQuestions: string[];
  suggestedReplyDraft: string | null;
  triageProvider: "deterministic" | "cloudflare_workers_ai" | "openai";
  triageModel: string;
  mainProvider: "openai" | "cloudflare_workers_ai" | null;
  mainModel: string | null;
  usedFallback: boolean;
  proactiveCallDecision: ProactiveCallDecision | null;
}

export interface CloudEvent {
  id: string;
  tenantId: string;
  integrationId: string | null;
  source: EventSource;
  provider: IntegrationProvider;
  externalEventId: string;
  eventType: string;
  signatureVerified: boolean;
  status: CloudEventStatus;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  occurredAt: string;
  receivedAt: string;
  processedAt: string | null;
  payload: Record<string, unknown>;
  normalized: NormalizedCloudEvent;
  triage: EventTriageRecord | null;
  lastError: string | null;
  correlationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EventProcessingAttempt {
  id: number;
  tenantId: string;
  eventId: string;
  attemptNumber: number;
  stage:
    | "deterministic_rules"
    | "edge_triage_ai"
    | "main_ai_analysis"
    | "delivery_dispatch";
  outcome: "succeeded" | "skipped" | "retry_scheduled" | "dead_lettered";
  aiProvider: "deterministic" | "cloudflare_workers_ai" | "openai" | null;
  aiModel: string | null;
  durationMs: number;
  errorMessage: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface DeterministicFilterOutcome {
  skipAi: boolean;
  classification?: EventClassification;
  urgency?: EventUrgency;
  reason?: string;
}

export function evaluateDeterministicEventFilter(
  normalized: NormalizedCloudEvent,
): DeterministicFilterOutcome {
  if (normalized.isEcho || normalized.eventType === "messenger.echo") {
    return {
      skipAi: true,
      classification: "routine_engagement",
      urgency: "digest",
      reason: "page_echo_message",
    };
  }

  if (
    normalized.eventType === "messenger.delivery_receipt" ||
    normalized.eventType === "messenger.read_receipt"
  ) {
    return {
      skipAi: true,
      classification: "routine_engagement",
      urgency: "digest",
      reason: "transport_receipt",
    };
  }

  if (
    normalized.eventType === "page.reaction" &&
    (!normalized.text || normalized.text.trim().length === 0)
  ) {
    return {
      skipAi: true,
      classification: "routine_engagement",
      urgency: "digest",
      reason: "reaction_only_event",
    };
  }

  const trimmed = normalized.text?.trim() ?? "";
  if (
    trimmed.length === 0 &&
    !normalized.referralPostId &&
    !normalized.referralAdId
  ) {
    return {
      skipAi: true,
      classification: "routine_engagement",
      urgency: "digest",
      reason: "empty_payload_without_referral",
    };
  }

  return { skipAi: false };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toIsoFromTimestamp(ts: unknown): string {
  if (typeof ts === "number" && Number.isFinite(ts)) {
    const ms = ts > 1_000_000_000_000 ? ts : ts * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof ts === "string" && ts.trim().length > 0) {
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
}

/**
 * Normalizes Meta (Facebook Page / Messenger) webhook envelopes and custom
 * webhook events into deterministic, tenant-routable NormalizedCloudEvent items.
 */
export function normalizeIncomingWebhook(
  provider: IntegrationProvider,
  rawPayload: unknown,
): NormalizedCloudEvent[] {
  const root = asRecord(rawPayload);
  if (!root) {
    return [];
  }

  if (provider === "facebook_page" || provider === "instagram_professional") {
    const entries = Array.isArray(root.entry) ? root.entry : [];
    const results: NormalizedCloudEvent[] = [];

    for (const rawEntry of entries) {
      const entry = asRecord(rawEntry);
      if (!entry) continue;
      const pageId = typeof entry.id === "string" ? entry.id : "";
      if (!pageId) continue;

      // Messenger messaging events
      const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
      for (let i = 0; i < messaging.length; i++) {
        const item = asRecord(messaging[i]);
        if (!item) continue;

        const sender = asRecord(item.sender);
        const message = asRecord(item.message);
        const delivery = asRecord(item.delivery);
        const read = asRecord(item.read);
        const referral =
          asRecord(item.referral) ??
          asRecord(asRecord(item.postback)?.referral) ??
          asRecord(message?.referral);

        const occurredAt = toIsoFromTimestamp(item.timestamp ?? entry.time);
        const senderId =
          typeof sender?.id === "string" ? sender.id : null;

        if (delivery) {
          results.push({
            externalAccountId: pageId,
            externalEventId: `delivery:${String(delivery.watermark ?? item.timestamp ?? i)}`,
            eventType: "messenger.delivery_receipt",
            senderId,
            senderName: null,
            text: null,
            isEcho: false,
            referralPostId: null,
            referralAdId: null,
            occurredAt,
            rawSnippet: item,
          });
          continue;
        }

        if (read) {
          results.push({
            externalAccountId: pageId,
            externalEventId: `read:${String(read.watermark ?? item.timestamp ?? i)}`,
            eventType: "messenger.read_receipt",
            senderId,
            senderName: null,
            text: null,
            isEcho: false,
            referralPostId: null,
            referralAdId: null,
            occurredAt,
            rawSnippet: item,
          });
          continue;
        }

        if (message) {
          const isEcho = Boolean(message.is_echo);
          const mid =
            typeof message.mid === "string" && message.mid.length > 0
              ? message.mid
              : `msg:${pageId}:${String(item.timestamp ?? i)}`;
          const text =
            typeof message.text === "string" ? message.text : null;

          const referralPostId =
            typeof referral?.post_id === "string"
              ? referral.post_id
              : typeof referral?.ref === "string"
                ? referral.ref
                : null;
          const referralAdId =
            typeof referral?.ad_id === "string" ? referral.ad_id : null;

          results.push({
            externalAccountId: pageId,
            externalEventId: mid,
            eventType: isEcho ? "messenger.echo" : "messenger.message_received",
            senderId,
            senderName: null,
            text,
            isEcho,
            referralPostId,
            referralAdId,
            occurredAt,
            rawSnippet: item,
          });
        }
      }

      // Page feed changes (comments, reactions)
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (let i = 0; i < changes.length; i++) {
        const change = asRecord(changes[i]);
        const value = asRecord(change?.value);
        if (!change || !value) continue;

        const field = typeof change.field === "string" ? change.field : "feed";
        const itemType = typeof value.item === "string" ? value.item : field;
        const from = asRecord(value.from);
        const eventId =
          typeof value.comment_id === "string"
            ? value.comment_id
            : typeof value.reaction_type === "string"
              ? `reaction:${String(value.post_id ?? pageId)}:${String(from?.id ?? i)}:${String(value.created_time ?? entry.time ?? i)}`
              : `change:${pageId}:${String(value.created_time ?? entry.time ?? i)}:${i}`;

        const eventType =
          itemType === "comment"
            ? "page.comment_created"
            : itemType === "reaction"
              ? "page.reaction"
              : `page.${itemType}`;

        results.push({
          externalAccountId: pageId,
          externalEventId: eventId,
          eventType,
          senderId: typeof from?.id === "string" ? from.id : null,
          senderName: typeof from?.name === "string" ? from.name : null,
          text: typeof value.message === "string" ? value.message : null,
          isEcho: from?.id === pageId,
          referralPostId:
            typeof value.post_id === "string" ? value.post_id : null,
          referralAdId: null,
          occurredAt: toIsoFromTimestamp(value.created_time ?? entry.time),
          rawSnippet: value,
        });
      }
    }

    return results;
  }

  // Generic custom_webhook payload
  const externalAccountId =
    typeof root.externalAccountId === "string"
      ? root.externalAccountId.trim()
      : "";
  const externalEventId =
    typeof root.externalEventId === "string"
      ? root.externalEventId.trim()
      : "";
  if (!externalAccountId || !externalEventId) {
    return [];
  }

  return [
    {
      externalAccountId,
      externalEventId,
      eventType:
        typeof root.eventType === "string" && root.eventType.trim().length > 0
          ? root.eventType.trim()
          : "custom.inquiry_received",
      senderId: typeof root.senderId === "string" ? root.senderId : null,
      senderName: typeof root.senderName === "string" ? root.senderName : null,
      text: typeof root.text === "string" ? root.text : null,
      isEcho: Boolean(root.isEcho),
      referralPostId:
        typeof root.referralPostId === "string" ? root.referralPostId : null,
      referralAdId:
        typeof root.referralAdId === "string" ? root.referralAdId : null,
      occurredAt: toIsoFromTimestamp(root.occurredAt),
      rawSnippet: root,
    },
  ];
}
