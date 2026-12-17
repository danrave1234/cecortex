import type {
  AuditLogEntry,
  CloudEvent,
  CloudEventStatus,
  CreateAuditLogInput,
  CreateIntegrationInput,
  CreateInvitationInput,
  CreateTenantInput,
  EventProcessingAttempt,
  EventSource,
  EventTriageRecord,
  IntegrationProvider,
  IntegrationStatus,
  MonthlyUsageRollup,
  NormalizedCloudEvent,
  Profile,
  RecordUsageInput,
  Tenant,
  TenantAiRoutingSettings,
  TenantAssistantSettings,
  TenantBranding,
  TenantIntegration,
  TenantInvitation,
  TenantMembership,
  TenantQuota,
  UpdateAiRoutingSettingsInput,
  UpdateAssistantSettingsInput,
  UpdateBrandingInput,
  UpdateDeliveryPreferencesInput,
  UpdateMemberInput,
  UsageLedgerEntry,
  UserDeliveryPreferences,
} from "@cecortex/domain";

export class RepositoryError extends Error {
  readonly code:
    | "NOT_FOUND"
    | "CONFLICT"
    | "FORBIDDEN"
    | "INVALID_STATE"
    | "TRANSIENT"
    | "INTERNAL";
  readonly retryable: boolean;

  constructor(
    code: RepositoryError["code"],
    message: string,
    retryable = code === "TRANSIENT",
  ) {
    super(message);
    this.name = "RepositoryError";
    this.code = code;
    this.retryable = retryable;
  }
}

export interface TenantMemberWithProfile extends TenantMembership {
  profile: Pick<Profile, "id" | "email" | "fullName" | "avatarUrl">;
}

export interface TenantOverview {
  tenant: Tenant;
  membership: TenantMembership;
  branding: TenantBranding;
  assistant: TenantAssistantSettings;
  quota: TenantQuota;
  monthlyUsage: MonthlyUsageRollup;
}

export interface RecordUsageResult {
  entry: UsageLedgerEntry;
  deduplicated: boolean;
}

export interface IngestCloudEventInput {
  tenantId: string;
  integrationId: string | null;
  source: EventSource;
  provider: IntegrationProvider;
  externalEventId: string;
  eventType: string;
  signatureVerified: boolean;
  occurredAt: string;
  payload: Record<string, unknown>;
  normalized: NormalizedCloudEvent;
  correlationId: string | null;
}

export interface IngestCloudEventResult {
  event: CloudEvent;
  deduplicated: boolean;
}

export interface UpdateCloudEventProcessingInput {
  /** Match the exact row observed by this producer or worker. A lost race returns null. */
  expected?: Pick<CloudEvent, "status" | "attemptCount" | "updatedAt">;
  status: CloudEventStatus;
  attemptCount?: number;
  nextRetryAt?: string | null;
  processedAt?: string | null;
  triage?: EventTriageRecord | null;
  lastError?: string | null;
}

/** Queue delivery numbers restart on every send. Only a successful claim spends an attempt. */
export function cloudEventClaim(event: CloudEvent): UpdateCloudEventProcessingInput | null {
  if (event.attemptCount >= event.maxAttempts) return null;
  if (event.status === "failed") {
    if (!event.nextRetryAt || Date.parse(event.nextRetryAt) > Date.now()) return null;
  } else if (event.status !== "pending" && event.status !== "queued") {
    return null;
  }
  return {
    expected: event,
    status: "processing",
    attemptCount: event.attemptCount + 1,
    nextRetryAt: null,
  };
}

/** Allow a longer grace period for work already sent to the queue or claimed by a worker. */
export function cloudEventRetryCutoffs(now: string) {
  const time = Date.parse(now);
  return {
    failed: new Date(time).toISOString(),
    pending: new Date(time - 2 * 60_000).toISOString(),
    inFlight: new Date(time - 30 * 60_000).toISOString(),
  };
}

export interface AppendEventAttemptInput {
  tenantId: string;
  eventId: string;
  attemptNumber: number;
  stage: EventProcessingAttempt["stage"];
  outcome: EventProcessingAttempt["outcome"];
  aiProvider: EventProcessingAttempt["aiProvider"];
  aiModel: string | null;
  durationMs: number;
  errorMessage: string | null;
  details: Record<string, unknown>;
}

export interface UpdateIntegrationHealthInput {
  status?: IntegrationStatus;
  lastWebhookAt?: string;
  lastSyncAt?: string;
  lastSyncStatus?: "ok" | "partial" | "failed";
  consecutiveFailures?: number;
  lastErrorMessage?: string | null;
}

export interface FoundationRepository {
  ensureProfile(input: {
    id: string;
    email: string;
    fullName?: string;
  }): Promise<Profile>;

  createTenantWorkspace(
    actorUserId: string,
    input: CreateTenantInput,
  ): Promise<TenantOverview>;

  listUserTenants(userId: string): Promise<
    Array<{
      tenant: Tenant;
      membership: TenantMembership;
      branding: TenantBranding;
    }>
  >;

  getMembership(
    tenantId: string,
    userId: string,
  ): Promise<TenantMembership | null>;

  getTenantById(tenantId: string): Promise<Tenant | null>;

  getTenantOverview(
    tenantId: string,
    userId: string,
  ): Promise<TenantOverview | null>;

  listTenantMembers(tenantId: string): Promise<TenantMemberWithProfile[]>;

  createInvitation(
    tenantId: string,
    actorUserId: string,
    input: CreateInvitationInput,
    tokenHash: string,
  ): Promise<TenantInvitation>;

  updateMembership(
    tenantId: string,
    targetUserId: string,
    input: UpdateMemberInput,
  ): Promise<TenantMembership>;

  updateBranding(
    tenantId: string,
    actorUserId: string,
    input: UpdateBrandingInput,
  ): Promise<TenantBranding>;

  updateAssistantSettings(
    tenantId: string,
    actorUserId: string,
    input: UpdateAssistantSettingsInput,
  ): Promise<TenantAssistantSettings>;

  getUserDeliveryPreferences(
    tenantId: string,
    userId: string,
  ): Promise<UserDeliveryPreferences>;

  upsertUserDeliveryPreferences(
    tenantId: string,
    userId: string,
    input: UpdateDeliveryPreferencesInput,
  ): Promise<UserDeliveryPreferences>;

  getTenantQuota(tenantId: string): Promise<TenantQuota | null>;

  recordUsage(
    tenantId: string,
    actorUserId: string | null,
    input: RecordUsageInput,
  ): Promise<RecordUsageResult>;

  getMonthlyUsageRollup(
    tenantId: string,
    billingMonth: string,
  ): Promise<MonthlyUsageRollup>;

  appendAuditLog(input: CreateAuditLogInput): Promise<AuditLogEntry>;

  listAuditLogs(
    tenantId: string,
    limit?: number,
  ): Promise<AuditLogEntry[]>;

  // Phase 2: Integrations, Cloud Events & Hybrid AI Routing
  createIntegration(
    tenantId: string,
    actorUserId: string,
    input: CreateIntegrationInput,
  ): Promise<TenantIntegration>;

  listIntegrations(tenantId: string): Promise<TenantIntegration[]>;

  getIntegrationById(
    tenantId: string,
    integrationId: string,
  ): Promise<TenantIntegration | null>;

  /**
   * Looks an integration up by id alone, for an incoming webhook whose URL carries that id.
   * The id is an unguessable UUID and the caller must still verify the request's signature
   * with that integration's own secret before trusting anything in it.
   */
  getIntegrationForWebhook(integrationId: string): Promise<TenantIntegration | null>;

  findActiveIntegrationByExternalAccount(
    provider: IntegrationProvider,
    externalAccountId: string,
  ): Promise<TenantIntegration | null>;

  updateIntegrationHealth(
    tenantId: string,
    integrationId: string,
    input: UpdateIntegrationHealthInput,
  ): Promise<TenantIntegration | null>;

  listExpiringIntegrations(withinHours: number): Promise<TenantIntegration[]>;

  ingestCloudEvent(input: IngestCloudEventInput): Promise<IngestCloudEventResult>;

  getCloudEvent(
    tenantId: string,
    eventId: string,
  ): Promise<CloudEvent | null>;

  listCloudEvents(
    tenantId: string,
    limit?: number,
  ): Promise<CloudEvent[]>;

  updateCloudEventProcessing(
    tenantId: string,
    eventId: string,
    input: UpdateCloudEventProcessingInput,
  ): Promise<CloudEvent | null>;

  claimCloudEventForProcessing(
    tenantId: string,
    eventId: string,
  ): Promise<CloudEvent | null>;

  appendEventProcessingAttempt(
    input: AppendEventAttemptInput,
  ): Promise<EventProcessingAttempt>;

  listEventProcessingAttempts(
    tenantId: string,
    eventId: string,
  ): Promise<EventProcessingAttempt[]>;

  listRetryDueEvents(nowIso: string, limit?: number): Promise<CloudEvent[]>;

  getAiRoutingSettings(tenantId: string): Promise<TenantAiRoutingSettings>;

  updateAiRoutingSettings(
    tenantId: string,
    actorUserId: string,
    input: UpdateAiRoutingSettingsInput,
  ): Promise<TenantAiRoutingSettings>;
}
