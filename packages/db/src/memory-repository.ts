import {
  DEFAULT_OPENAI_MAIN_MODEL,
  DEFAULT_OPENAI_REASONING_MODEL,
  DEFAULT_WORKERS_AI_EMBEDDING_MODEL,
  DEFAULT_WORKERS_AI_TRIAGE_MODEL,
  toUtcBillingMonth,
  type AuditLogEntry,
  type CloudEvent,
  type CreateAuditLogInput,
  type CreateIntegrationInput,
  type CreateInvitationInput,
  type CreateTenantInput,
  type EventProcessingAttempt,
  type IntegrationProvider,
  type MonthlyUsageRollup,
  type Profile,
  type RecordUsageInput,
  type Tenant,
  type TenantAiRoutingSettings,
  type TenantAssistantSettings,
  type TenantBranding,
  type TenantIntegration,
  type TenantInvitation,
  type TenantMembership,
  type TenantQuota,
  type UpdateAiRoutingSettingsInput,
  type UpdateAssistantSettingsInput,
  type UpdateBrandingInput,
  type UpdateDeliveryPreferencesInput,
  type UpdateMemberInput,
  type UsageLedgerEntry,
  type UserDeliveryPreferences,
} from "@cecortex/domain";
import {
  cloudEventClaim,
  cloudEventRetryCutoffs,
  RepositoryError,
  type AppendEventAttemptInput,
  type FoundationRepository,
  type IngestCloudEventInput,
  type IngestCloudEventResult,
  type RecordUsageResult,
  type TenantMemberWithProfile,
  type TenantOverview,
  type UpdateCloudEventProcessingInput,
  type UpdateIntegrationHealthInput,
} from "./repository.js";

function nowIso(): string {
  return new Date().toISOString();
}

function makeUuid(): string {
  return crypto.randomUUID();
}

export class MemoryFoundationRepository implements FoundationRepository {
  private readonly profiles = new Map<string, Profile>();
  private readonly tenants = new Map<string, Tenant>();
  private readonly memberships = new Map<string, TenantMembership>();
  private readonly invitations = new Map<string, TenantInvitation & { tokenHash: string }>();
  private readonly brandings = new Map<string, TenantBranding>();
  private readonly assistants = new Map<string, TenantAssistantSettings>();
  private readonly deliveryPrefs = new Map<string, UserDeliveryPreferences>();
  private readonly quotas = new Map<string, TenantQuota>();
  private readonly usageLedger: UsageLedgerEntry[] = [];
  private readonly auditLogs: AuditLogEntry[] = [];
  private readonly integrations = new Map<string, TenantIntegration>();
  private readonly cloudEvents = new Map<string, CloudEvent>();
  private readonly eventAttempts: EventProcessingAttempt[] = [];
  private readonly aiRouting = new Map<string, TenantAiRoutingSettings>();
  private nextUsageId = 1;
  private nextAuditId = 1;
  private nextAttemptId = 1;

  private membershipKey(tenantId: string, userId: string): string {
    return `${tenantId}:${userId}`;
  }

  async ensureProfile(input: {
    id: string;
    email: string;
    fullName?: string;
  }): Promise<Profile> {
    const existing = this.profiles.get(input.id);
    if (existing) {
      return existing;
    }
    const ts = nowIso();
    const profile: Profile = {
      id: input.id,
      email: input.email,
      fullName: input.fullName ?? "",
      avatarUrl: null,
      preferredLocale: "en",
      createdAt: ts,
      updatedAt: ts,
    };
    this.profiles.set(profile.id, profile);
    return profile;
  }

  async createTenantWorkspace(
    actorUserId: string,
    input: CreateTenantInput,
  ): Promise<TenantOverview> {
    for (const existing of this.tenants.values()) {
      if (existing.slug === input.slug) {
        throw new RepositoryError(
          "CONFLICT",
          `Tenant slug '${input.slug}' is already taken.`,
        );
      }
    }

    const ts = nowIso();
    const tenantId = makeUuid();

    if (!this.profiles.has(actorUserId)) {
      await this.ensureProfile({
        id: actorUserId,
        email: `${actorUserId}@cecortex.local`,
        fullName: "Workspace Owner",
      });
    }

    const tenant: Tenant = {
      id: tenantId,
      slug: input.slug,
      name: input.name,
      tenantType: input.tenantType,
      status: "active",
      defaultTimezone: input.defaultTimezone,
      defaultCurrency: input.defaultCurrency,
      createdBy: actorUserId,
      createdAt: ts,
      updatedAt: ts,
    };
    this.tenants.set(tenantId, tenant);

    const membership: TenantMembership = {
      id: makeUuid(),
      tenantId,
      userId: actorUserId,
      role: "owner",
      status: "active",
      grantedPermissions: [],
      revokedPermissions: [],
      invitedBy: null,
      joinedAt: ts,
      createdAt: ts,
      updatedAt: ts,
    };
    this.memberships.set(this.membershipKey(tenantId, actorUserId), membership);

    const branding: TenantBranding = {
      tenantId,
      productName: input.productName ?? "CeCortex",
      logoUrl: null,
      faviconUrl: null,
      primaryColor: "#0F172A",
      accentColor: "#2563EB",
      customDomain: null,
      customDomainVerifiedAt: null,
      hidePoweredBy: false,
      updatedBy: actorUserId,
      createdAt: ts,
      updatedAt: ts,
    };
    this.brandings.set(tenantId, branding);

    const assistant: TenantAssistantSettings = {
      tenantId,
      assistantName: input.assistantName ?? "Cece",
      communicationStyle: "concise_professional",
      defaultLanguage: "en",
      customInstructions: "",
      voiceProvider: "device_native",
      voiceId: null,
      speakingRate: 1.0,
      requireApprovalForOutbound: true,
      updatedBy: actorUserId,
      createdAt: ts,
      updatedAt: ts,
    };
    this.assistants.set(tenantId, assistant);

    const quota: TenantQuota = {
      tenantId,
      planTier: "starter",
      monthlyAiTokensLimit: 1_000_000,
      monthlyVoiceCallSecondsLimit: 3_600,
      monthlyEventsLimit: 50_000,
      monthlyBudgetUsdMicros: 25_000_000,
      alertThresholdPercent: 80,
      hardStopOnLimit: true,
      updatedBy: actorUserId,
      createdAt: ts,
      updatedAt: ts,
    };
    this.quotas.set(tenantId, quota);

    this.deliveryPrefs.set(this.membershipKey(tenantId, actorUserId), {
      id: makeUuid(),
      tenantId,
      userId: actorUserId,
      timezone: input.defaultTimezone,
      quietHoursEnabled: true,
      quietHoursStart: "22:00:00",
      quietHoursEnd: "07:00:00",
      pushEnabled: true,
      digestFrequency: "daily",
      proactiveCallsEnabled: true,
      callMinUrgency: "urgent",
      callCooldownSeconds: 300,
      callAllowedCategories: [
        "high_intent_inquiry",
        "appointment_change",
        "time_sensitive_issue",
      ],
      callActionPermissions: {
        create_task: "pre_authorized",
        add_note: "pre_authorized",
        update_lead_status: "verbal_confirmation",
        send_customer_reply: "verbal_confirmation",
      },
      createdAt: ts,
      updatedAt: ts,
    });

    const monthlyUsage = await this.getMonthlyUsageRollup(
      tenantId,
      toUtcBillingMonth(),
    );

    return {
      tenant,
      membership,
      branding,
      assistant,
      quota,
      monthlyUsage,
    };
  }

  async addDirectMemberForSeed(input: {
    tenantId: string;
    userId: string;
    role: TenantMembership["role"];
    invitedBy: string | null;
  }): Promise<TenantMembership> {
    const tenant = this.tenants.get(input.tenantId);
    if (!tenant) {
      throw new RepositoryError("NOT_FOUND", "Tenant not found.");
    }
    if (tenant.tenantType === "independent_agent") {
      const existing = [...this.memberships.values()].filter(
        (m) => m.tenantId === input.tenantId && m.userId !== input.userId,
      );
      if (existing.length >= 1) {
        throw new RepositoryError(
          "INVALID_STATE",
          "Independent agent workspaces support a single member.",
        );
      }
    }
    const ts = nowIso();
    const membership: TenantMembership = {
      id: makeUuid(),
      tenantId: input.tenantId,
      userId: input.userId,
      role: input.role,
      status: "active",
      grantedPermissions: [],
      revokedPermissions: [],
      invitedBy: input.invitedBy,
      joinedAt: ts,
      createdAt: ts,
      updatedAt: ts,
    };
    this.memberships.set(this.membershipKey(input.tenantId, input.userId), membership);
    return membership;
  }

  async listUserTenants(userId: string): Promise<
    Array<{
      tenant: Tenant;
      membership: TenantMembership;
      branding: TenantBranding;
    }>
  > {
    const results: Array<{
      tenant: Tenant;
      membership: TenantMembership;
      branding: TenantBranding;
    }> = [];

    for (const membership of this.memberships.values()) {
      if (membership.userId !== userId || membership.status !== "active") {
        continue;
      }
      const tenant = this.tenants.get(membership.tenantId);
      const branding = this.brandings.get(membership.tenantId);
      if (tenant && branding) {
        results.push({ tenant, membership, branding });
      }
    }

    return results;
  }

  async getMembership(
    tenantId: string,
    userId: string,
  ): Promise<TenantMembership | null> {
    return this.memberships.get(this.membershipKey(tenantId, userId)) ?? null;
  }

  async getTenantById(tenantId: string): Promise<Tenant | null> {
    return this.tenants.get(tenantId) ?? null;
  }

  async setTenantStatusForTest(
    tenantId: string,
    status: Tenant["status"],
  ): Promise<void> {
    const tenant = this.tenants.get(tenantId);
    if (tenant) {
      this.tenants.set(tenantId, { ...tenant, status, updatedAt: nowIso() });
    }
  }

  async getTenantOverview(
    tenantId: string,
    userId: string,
  ): Promise<TenantOverview | null> {
    const membership = await this.getMembership(tenantId, userId);
    if (!membership || membership.status !== "active") {
      return null;
    }
    const tenant = this.tenants.get(tenantId);
    const branding = this.brandings.get(tenantId);
    const assistant = this.assistants.get(tenantId);
    const quota = this.quotas.get(tenantId);
    if (!tenant || !branding || !assistant || !quota) {
      return null;
    }
    const monthlyUsage = await this.getMonthlyUsageRollup(
      tenantId,
      toUtcBillingMonth(),
    );
    return { tenant, membership, branding, assistant, quota, monthlyUsage };
  }

  async listTenantMembers(tenantId: string): Promise<TenantMemberWithProfile[]> {
    const members: TenantMemberWithProfile[] = [];
    for (const membership of this.memberships.values()) {
      if (membership.tenantId !== tenantId) {
        continue;
      }
      const profile = this.profiles.get(membership.userId) ?? {
        id: membership.userId,
        email: `${membership.userId}@cecortex.local`,
        fullName: "",
        avatarUrl: null,
      };
      members.push({
        ...membership,
        profile: {
          id: profile.id,
          email: profile.email,
          fullName: profile.fullName,
          avatarUrl: profile.avatarUrl,
        },
      });
    }
    return members;
  }

  async createInvitation(
    tenantId: string,
    actorUserId: string,
    input: CreateInvitationInput,
    tokenHash: string,
  ): Promise<TenantInvitation> {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) {
      throw new RepositoryError("NOT_FOUND", "Tenant not found.");
    }
    if (tenant.tenantType === "independent_agent") {
      throw new RepositoryError(
        "INVALID_STATE",
        "Independent agent workspaces support a single member; upgrade to brokerage to invite team members.",
      );
    }

    for (const inv of this.invitations.values()) {
      if (
        inv.tenantId === tenantId &&
        inv.status === "pending" &&
        inv.email.toLowerCase() === input.email.toLowerCase()
      ) {
        throw new RepositoryError(
          "CONFLICT",
          `A pending invitation already exists for ${input.email}.`,
        );
      }
    }

    const ts = nowIso();
    const expiresAt = new Date(
      Date.now() + input.expiresInHours * 3600 * 1000,
    ).toISOString();
    const invitation: TenantInvitation & { tokenHash: string } = {
      id: makeUuid(),
      tenantId,
      email: input.email.toLowerCase(),
      role: input.role,
      status: "pending",
      invitedBy: actorUserId,
      expiresAt,
      acceptedAt: null,
      createdAt: ts,
      updatedAt: ts,
      tokenHash,
    };
    this.invitations.set(invitation.id, invitation);
    const { tokenHash: _hidden, ...publicInvitation } = invitation;
    return publicInvitation;
  }

  async updateMembership(
    tenantId: string,
    targetUserId: string,
    input: UpdateMemberInput,
  ): Promise<TenantMembership> {
    const key = this.membershipKey(tenantId, targetUserId);
    const current = this.memberships.get(key);
    if (!current) {
      throw new RepositoryError("NOT_FOUND", "Membership not found.");
    }

    const nextRole = input.role ?? current.role;
    const nextStatus = input.status ?? current.status;

    if (
      current.role === "owner" &&
      current.status === "active" &&
      (nextRole !== "owner" || nextStatus !== "active")
    ) {
      const otherOwners = [...this.memberships.values()].filter(
        (m) =>
          m.tenantId === tenantId &&
          m.userId !== targetUserId &&
          m.role === "owner" &&
          m.status === "active",
      );
      if (otherOwners.length === 0) {
        throw new RepositoryError(
          "CONFLICT",
          "Cannot remove, suspend, or demote the last active owner.",
        );
      }
    }

    const updated: TenantMembership = {
      ...current,
      role: nextRole,
      status: nextStatus,
      grantedPermissions: input.grantedPermissions ?? current.grantedPermissions,
      revokedPermissions: input.revokedPermissions ?? current.revokedPermissions,
      updatedAt: nowIso(),
    };
    this.memberships.set(key, updated);
    return updated;
  }

  async updateBranding(
    tenantId: string,
    actorUserId: string,
    input: UpdateBrandingInput,
  ): Promise<TenantBranding> {
    const current = this.brandings.get(tenantId);
    if (!current) {
      throw new RepositoryError("NOT_FOUND", "Tenant branding not found.");
    }

    if (input.customDomain) {
      for (const other of this.brandings.values()) {
        if (
          other.tenantId !== tenantId &&
          other.customDomain === input.customDomain
        ) {
          throw new RepositoryError(
            "CONFLICT",
            `Custom domain '${input.customDomain}' is already claimed.`,
          );
        }
      }
    }

    const updated: TenantBranding = {
      ...current,
      productName: input.productName ?? current.productName,
      logoUrl: input.logoUrl !== undefined ? input.logoUrl : current.logoUrl,
      faviconUrl:
        input.faviconUrl !== undefined ? input.faviconUrl : current.faviconUrl,
      primaryColor: input.primaryColor ?? current.primaryColor,
      accentColor: input.accentColor ?? current.accentColor,
      customDomain:
        input.customDomain !== undefined
          ? input.customDomain
          : current.customDomain,
      hidePoweredBy: input.hidePoweredBy ?? current.hidePoweredBy,
      updatedBy: actorUserId,
      updatedAt: nowIso(),
    };
    this.brandings.set(tenantId, updated);
    return updated;
  }

  async updateAssistantSettings(
    tenantId: string,
    actorUserId: string,
    input: UpdateAssistantSettingsInput,
  ): Promise<TenantAssistantSettings> {
    const current = this.assistants.get(tenantId);
    if (!current) {
      throw new RepositoryError(
        "NOT_FOUND",
        "Tenant assistant settings not found.",
      );
    }

    const updated: TenantAssistantSettings = {
      ...current,
      assistantName: input.assistantName ?? current.assistantName,
      communicationStyle: input.communicationStyle ?? current.communicationStyle,
      defaultLanguage: input.defaultLanguage ?? current.defaultLanguage,
      customInstructions: input.customInstructions ?? current.customInstructions,
      voiceProvider: input.voiceProvider ?? current.voiceProvider,
      voiceId: input.voiceId !== undefined ? input.voiceId : current.voiceId,
      speakingRate: input.speakingRate ?? current.speakingRate,
      requireApprovalForOutbound:
        input.requireApprovalForOutbound ?? current.requireApprovalForOutbound,
      updatedBy: actorUserId,
      updatedAt: nowIso(),
    };
    this.assistants.set(tenantId, updated);
    return updated;
  }

  async getUserDeliveryPreferences(
    tenantId: string,
    userId: string,
  ): Promise<UserDeliveryPreferences> {
    const key = this.membershipKey(tenantId, userId);
    const existing = this.deliveryPrefs.get(key);
    if (existing) {
      return existing;
    }
    const tenant = this.tenants.get(tenantId);
    const ts = nowIso();
    const created: UserDeliveryPreferences = {
      id: makeUuid(),
      tenantId,
      userId,
      timezone: tenant?.defaultTimezone ?? "UTC",
      quietHoursEnabled: true,
      quietHoursStart: "22:00:00",
      quietHoursEnd: "07:00:00",
      pushEnabled: true,
      digestFrequency: "daily",
      proactiveCallsEnabled: true,
      callMinUrgency: "urgent",
      callCooldownSeconds: 300,
      callAllowedCategories: [
        "high_intent_inquiry",
        "appointment_change",
        "time_sensitive_issue",
      ],
      callActionPermissions: {
        create_task: "pre_authorized",
        add_note: "pre_authorized",
        update_lead_status: "verbal_confirmation",
        send_customer_reply: "verbal_confirmation",
      },
      createdAt: ts,
      updatedAt: ts,
    };
    this.deliveryPrefs.set(key, created);
    return created;
  }

  async upsertUserDeliveryPreferences(
    tenantId: string,
    userId: string,
    input: UpdateDeliveryPreferencesInput,
  ): Promise<UserDeliveryPreferences> {
    const current = await this.getUserDeliveryPreferences(tenantId, userId);
    const updated: UserDeliveryPreferences = {
      ...current,
      timezone: input.timezone ?? current.timezone,
      quietHoursEnabled: input.quietHoursEnabled ?? current.quietHoursEnabled,
      quietHoursStart: input.quietHoursStart ?? current.quietHoursStart,
      quietHoursEnd: input.quietHoursEnd ?? current.quietHoursEnd,
      pushEnabled: input.pushEnabled ?? current.pushEnabled,
      digestFrequency: input.digestFrequency ?? current.digestFrequency,
      proactiveCallsEnabled:
        input.proactiveCallsEnabled ?? current.proactiveCallsEnabled,
      callMinUrgency: input.callMinUrgency ?? current.callMinUrgency,
      callCooldownSeconds:
        input.callCooldownSeconds ?? current.callCooldownSeconds,
      callAllowedCategories:
        input.callAllowedCategories ?? current.callAllowedCategories,
      callActionPermissions: {
        ...current.callActionPermissions,
        ...(input.callActionPermissions ?? {}),
      },
      updatedAt: nowIso(),
    };
    this.deliveryPrefs.set(this.membershipKey(tenantId, userId), updated);
    return updated;
  }

  async getTenantQuota(tenantId: string): Promise<TenantQuota | null> {
    return this.quotas.get(tenantId) ?? null;
  }

  async recordUsage(
    tenantId: string,
    actorUserId: string | null,
    input: RecordUsageInput,
  ): Promise<RecordUsageResult> {
    if (!this.tenants.has(tenantId)) {
      throw new RepositoryError("NOT_FOUND", "Tenant not found.");
    }

    const existing = this.usageLedger.find(
      (row) =>
        row.tenantId === tenantId && row.idempotencyKey === input.idempotencyKey,
    );
    if (existing) {
      return { entry: existing, deduplicated: true };
    }

    const occurredAt = input.occurredAt ?? nowIso();
    const billingMonth = toUtcBillingMonth(new Date(occurredAt));

    const entry: UsageLedgerEntry = {
      id: this.nextUsageId++,
      tenantId,
      actorUserId,
      category: input.category,
      provider: input.provider,
      model: input.model ?? null,
      quantity: input.quantity,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      estimatedCostUsdMicros: input.estimatedCostUsdMicros,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId ?? null,
      metadata: input.metadata,
      occurredAt,
      billingMonth,
    };
    this.usageLedger.push(entry);
    return { entry, deduplicated: false };
  }

  async getMonthlyUsageRollup(
    tenantId: string,
    billingMonth: string,
  ): Promise<MonthlyUsageRollup> {
    const rollup: MonthlyUsageRollup = {
      billingMonth,
      aiTokens: 0,
      voiceCallSeconds: 0,
      webhookEvents: 0,
      ttsCharacters: 0,
      pushNotifications: 0,
      estimatedCostUsdMicros: 0,
    };

    for (const row of this.usageLedger) {
      if (row.tenantId !== tenantId || row.billingMonth !== billingMonth) {
        continue;
      }
      rollup.estimatedCostUsdMicros += row.estimatedCostUsdMicros;
      if (row.category === "ai_tokens") {
        rollup.aiTokens += row.quantity;
      } else if (row.category === "voice_call_seconds") {
        rollup.voiceCallSeconds += row.quantity;
      } else if (row.category === "webhook_events") {
        rollup.webhookEvents += row.quantity;
      } else if (row.category === "tts_characters") {
        rollup.ttsCharacters += row.quantity;
      } else if (row.category === "push_notifications") {
        rollup.pushNotifications += row.quantity;
      }
    }

    return rollup;
  }

  async appendAuditLog(input: CreateAuditLogInput): Promise<AuditLogEntry> {
    const entry: AuditLogEntry = {
      ...input,
      id: this.nextAuditId++,
      createdAt: nowIso(),
    };
    this.auditLogs.push(entry);
    return entry;
  }

  async listAuditLogs(tenantId: string, limit = 50): Promise<AuditLogEntry[]> {
    return this.auditLogs
      .filter((row) => row.tenantId === tenantId)
      .slice(-limit)
      .reverse();
  }

  async createIntegration(
    tenantId: string,
    actorUserId: string,
    input: CreateIntegrationInput,
  ): Promise<TenantIntegration> {
    if (!this.tenants.has(tenantId)) {
      throw new RepositoryError("NOT_FOUND", "Tenant not found.");
    }
    for (const existing of this.integrations.values()) {
      if (
        existing.provider === input.provider &&
        existing.externalAccountId === input.externalAccountId &&
        existing.status !== "disconnected"
      ) {
        throw new RepositoryError(
          "CONFLICT",
          "A record with these values already exists.",
        );
      }
    }
    const ts = nowIso();
    const integration: TenantIntegration = {
      id: makeUuid(),
      tenantId,
      provider: input.provider,
      externalAccountId: input.externalAccountId,
      displayName: input.displayName,
      status: "active",
      webhookSecretRef: input.webhookSecretRef ?? null,
      scopes: input.scopes,
      tokenExpiresAt: input.tokenExpiresAt ?? null,
      syncIntervalMinutes: input.syncIntervalMinutes,
      lastWebhookAt: null,
      lastSyncAt: null,
      lastSyncStatus: null,
      consecutiveFailures: 0,
      lastErrorMessage: null,
      metadata: input.metadata,
      createdBy: actorUserId,
      createdAt: ts,
      updatedAt: ts,
    };
    this.integrations.set(integration.id, integration);
    return integration;
  }

  async listIntegrations(tenantId: string): Promise<TenantIntegration[]> {
    return [...this.integrations.values()].filter(
      (item) => item.tenantId === tenantId,
    );
  }

  async getIntegrationById(
    tenantId: string,
    integrationId: string,
  ): Promise<TenantIntegration | null> {
    const item = this.integrations.get(integrationId);
    return item && item.tenantId === tenantId ? item : null;
  }

  async getIntegrationForWebhook(integrationId: string): Promise<TenantIntegration | null> {
    const item = this.integrations.get(integrationId);
    return item && item.status !== "disconnected" ? item : null;
  }

  async findActiveIntegrationByExternalAccount(
    provider: IntegrationProvider,
    externalAccountId: string,
  ): Promise<TenantIntegration | null> {
    for (const item of this.integrations.values()) {
      if (
        item.provider === provider &&
        item.externalAccountId === externalAccountId &&
        item.status !== "disconnected"
      ) {
        return item;
      }
    }
    return null;
  }

  async updateIntegrationHealth(
    tenantId: string,
    integrationId: string,
    input: UpdateIntegrationHealthInput,
  ): Promise<TenantIntegration | null> {
    const current = this.integrations.get(integrationId);
    if (!current || current.tenantId !== tenantId) return null;
    const updated: TenantIntegration = {
      ...current,
      status: input.status ?? current.status,
      lastWebhookAt: input.lastWebhookAt ?? current.lastWebhookAt,
      lastSyncAt: input.lastSyncAt ?? current.lastSyncAt,
      lastSyncStatus: input.lastSyncStatus ?? current.lastSyncStatus,
      consecutiveFailures:
        input.consecutiveFailures ?? current.consecutiveFailures,
      lastErrorMessage:
        input.lastErrorMessage !== undefined
          ? input.lastErrorMessage
          : current.lastErrorMessage,
      updatedAt: nowIso(),
    };
    this.integrations.set(integrationId, updated);
    return updated;
  }

  async listExpiringIntegrations(
    withinHours: number,
  ): Promise<TenantIntegration[]> {
    const cutoff = Date.now() + withinHours * 3600 * 1000;
    return [...this.integrations.values()].filter((item) => {
      if (item.status === "disconnected" || !item.tokenExpiresAt) return false;
      return new Date(item.tokenExpiresAt).getTime() <= cutoff;
    });
  }

  async ingestCloudEvent(
    input: IngestCloudEventInput,
  ): Promise<IngestCloudEventResult> {
    const accountId = input.normalized.externalAccountId;
    for (const existing of this.cloudEvents.values()) {
      if (
        existing.tenantId === input.tenantId &&
        existing.provider === input.provider &&
        existing.normalized.externalAccountId === accountId &&
        existing.externalEventId === input.externalEventId
      ) {
        return { event: existing, deduplicated: true };
      }
    }
    const ts = nowIso();
    const event: CloudEvent = {
      id: makeUuid(),
      tenantId: input.tenantId,
      integrationId: input.integrationId,
      source: input.source,
      provider: input.provider,
      externalEventId: input.externalEventId,
      eventType: input.eventType,
      signatureVerified: input.signatureVerified,
      status: "pending",
      attemptCount: 0,
      maxAttempts: 5,
      nextRetryAt: null,
      occurredAt: input.occurredAt,
      receivedAt: ts,
      processedAt: null,
      payload: input.payload,
      normalized: input.normalized,
      triage: null,
      lastError: null,
      correlationId: input.correlationId,
      createdAt: ts,
      updatedAt: ts,
    };
    this.cloudEvents.set(event.id, event);
    return { event, deduplicated: false };
  }

  async getCloudEvent(
    tenantId: string,
    eventId: string,
  ): Promise<CloudEvent | null> {
    const event = this.cloudEvents.get(eventId);
    return event && event.tenantId === tenantId ? event : null;
  }

  async listCloudEvents(tenantId: string, limit = 50): Promise<CloudEvent[]> {
    return [...this.cloudEvents.values()]
      .filter((e) => e.tenantId === tenantId)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, limit);
  }

  async updateCloudEventProcessing(
    tenantId: string,
    eventId: string,
    input: UpdateCloudEventProcessingInput,
  ): Promise<CloudEvent | null> {
    const current = this.cloudEvents.get(eventId);
    if (!current || current.tenantId !== tenantId) {
      if (input.expected) return null;
      throw new RepositoryError("NOT_FOUND", "Cloud event not found.");
    }
    const { expected } = input;
    if (expected && (
      current.status !== expected.status ||
      current.attemptCount !== expected.attemptCount ||
      current.updatedAt !== expected.updatedAt
    )) return null;
    const updated: CloudEvent = {
      ...current,
      status: input.status,
      attemptCount: input.attemptCount ?? current.attemptCount,
      nextRetryAt:
        input.nextRetryAt !== undefined ? input.nextRetryAt : current.nextRetryAt,
      processedAt:
        input.processedAt !== undefined ? input.processedAt : current.processedAt,
      triage: input.triage !== undefined ? input.triage : current.triage,
      lastError:
        input.lastError !== undefined ? input.lastError : current.lastError,
      updatedAt: nowIso(),
    };
    this.cloudEvents.set(eventId, updated);
    return updated;
  }

  async claimCloudEventForProcessing(
    tenantId: string,
    eventId: string,
  ): Promise<CloudEvent | null> {
    const current = await this.getCloudEvent(tenantId, eventId);
    const claim = current && cloudEventClaim(current);
    return claim && this.updateCloudEventProcessing(tenantId, eventId, claim);
  }

  async appendEventProcessingAttempt(
    input: AppendEventAttemptInput,
  ): Promise<EventProcessingAttempt> {
    const attempt: EventProcessingAttempt = {
      ...input,
      id: this.nextAttemptId++,
      createdAt: nowIso(),
    };
    this.eventAttempts.push(attempt);
    return attempt;
  }

  async listEventProcessingAttempts(
    tenantId: string,
    eventId: string,
  ): Promise<EventProcessingAttempt[]> {
    return this.eventAttempts.filter(
      (a) => a.tenantId === tenantId && a.eventId === eventId,
    );
  }

  async listRetryDueEvents(nowStr: string, limit = 25): Promise<CloudEvent[]> {
    const cutoff = cloudEventRetryCutoffs(nowStr);
    return [...this.cloudEvents.values()]
      .filter(
        (e) =>
          (e.status === "failed" &&
            e.nextRetryAt !== null &&
            Date.parse(e.nextRetryAt) <= Date.parse(cutoff.failed)) ||
          (e.status === "pending" && e.updatedAt <= cutoff.pending) ||
          ((e.status === "queued" || e.status === "processing") && e.updatedAt <= cutoff.inFlight),
      )
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .slice(0, limit);
  }

  async getAiRoutingSettings(
    tenantId: string,
  ): Promise<TenantAiRoutingSettings> {
    const existing = this.aiRouting.get(tenantId);
    if (existing) return existing;
    const ts = nowIso();
    const defaults: TenantAiRoutingSettings = {
      tenantId,
      triageProvider: "cloudflare_workers_ai",
      triageModel: DEFAULT_WORKERS_AI_TRIAGE_MODEL,
      mainProvider: "openai",
      mainModel: DEFAULT_OPENAI_MAIN_MODEL,
      reasoningModel: DEFAULT_OPENAI_REASONING_MODEL,
      embeddingProvider: "cloudflare_workers_ai",
      embeddingModel: DEFAULT_WORKERS_AI_EMBEDDING_MODEL,
      enableWorkersAiFallback: true,
      escalateToReasoningOnUrgent: false,
      updatedBy: null,
      createdAt: ts,
      updatedAt: ts,
    };
    this.aiRouting.set(tenantId, defaults);
    return defaults;
  }

  async updateAiRoutingSettings(
    tenantId: string,
    actorUserId: string,
    input: UpdateAiRoutingSettingsInput,
  ): Promise<TenantAiRoutingSettings> {
    const current = await this.getAiRoutingSettings(tenantId);
    const updated: TenantAiRoutingSettings = {
      ...current,
      triageProvider: input.triageProvider ?? current.triageProvider,
      triageModel: input.triageModel ?? current.triageModel,
      mainProvider: input.mainProvider ?? current.mainProvider,
      mainModel: input.mainModel ?? current.mainModel,
      reasoningModel: input.reasoningModel ?? current.reasoningModel,
      embeddingProvider: input.embeddingProvider ?? current.embeddingProvider,
      embeddingModel: input.embeddingModel ?? current.embeddingModel,
      enableWorkersAiFallback:
        input.enableWorkersAiFallback ?? current.enableWorkersAiFallback,
      escalateToReasoningOnUrgent:
        input.escalateToReasoningOnUrgent ??
        current.escalateToReasoningOnUrgent,
      updatedBy: actorUserId,
      updatedAt: nowIso(),
    };
    this.aiRouting.set(tenantId, updated);
    return updated;
  }
}

export interface SeededFoundationFixtures {
  repository: MemoryFoundationRepository;
  users: {
    mariaId: string;
    elenaId: string;
    marcoId: string;
    sophiaId: string;
  };
  tenants: {
    independentTenantId: string;
    brokerageTenantId: string;
  };
}

export async function createSeededMemoryRepository(): Promise<SeededFoundationFixtures> {
  const repository = new MemoryFoundationRepository();

  const mariaId = "11111111-1111-4111-8111-111111111111";
  const elenaId = "22222222-2222-4222-8222-222222222222";
  const marcoId = "33333333-3333-4333-8333-333333333333";
  const sophiaId = "44444444-4444-4444-8444-444444444444";

  await repository.ensureProfile({
    id: mariaId,
    email: "maria@santosrealty.ph",
    fullName: "Maria Santos",
  });
  await repository.ensureProfile({
    id: elenaId,
    email: "elena@harborstone.realty",
    fullName: "Elena Vance",
  });
  await repository.ensureProfile({
    id: marcoId,
    email: "marco@harborstone.realty",
    fullName: "Marco Reyes",
  });
  await repository.ensureProfile({
    id: sophiaId,
    email: "sophia@harborstone.realty",
    fullName: "Sophia Lin",
  });

  const ind = await repository.createTenantWorkspace(mariaId, {
    name: "Maria Santos Realty",
    slug: "maria-santos-realty",
    tenantType: "independent_agent",
    defaultTimezone: "Asia/Manila",
    defaultCurrency: "PHP",
    productName: "Maria Santos Concierge",
    assistantName: "Cece",
  });

  await repository.updateBranding(ind.tenant.id, mariaId, {
    primaryColor: "#184E3B",
    accentColor: "#B88428",
  });

  await repository.updateAssistantSettings(ind.tenant.id, mariaId, {
    communicationStyle: "warm_consultative",
    defaultLanguage: "en-PH",
    voiceProvider: "elevenlabs",
    voiceId: "cece_warm_v1",
  });

  await repository.recordUsage(ind.tenant.id, mariaId, {
    category: "ai_tokens",
    provider: "model_router",
    model: "fast-triage",
    quantity: 184000,
    inputTokens: 142000,
    outputTokens: 42000,
    estimatedCostUsdMicros: 420000,
    idempotencyKey: "seed-ind-tokens",
    metadata: {},
  });
  await repository.recordUsage(ind.tenant.id, mariaId, {
    category: "voice_call_seconds",
    provider: "elevenlabs",
    model: "conversational-v1",
    quantity: 1245,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUsdMicros: 1580000,
    idempotencyKey: "seed-ind-voice",
    metadata: { callOutcome: "answered" },
  });
  await repository.appendAuditLog({
    tenantId: ind.tenant.id,
    actorType: "user",
    actorUserId: mariaId,
    action: "tenant.created",
    resourceType: "tenant",
    resourceId: ind.tenant.id,
    approvalChannel: "ui",
    summary: "Created independent agent workspace Maria Santos Realty",
    metadata: {},
    ipAddress: null,
    userAgent: null,
    correlationId: "seed-001",
  });
  await repository.appendAuditLog({
    tenantId: ind.tenant.id,
    actorType: "assistant",
    actorUserId: mariaId,
    action: "call.action_executed",
    resourceType: "inquiry_reply",
    resourceId: "oakwood-3br-inq-09",
    approvalChannel: "voice_call",
    summary:
      "Verbally confirmed during proactive call and queued reply for Oakwood 3BR buyer inquiry",
    metadata: { propertyRef: "OAK-3BR" },
    ipAddress: null,
    userAgent: null,
    correlationId: "seed-002",
  });

  const brk = await repository.createTenantWorkspace(elenaId, {
    name: "Harborstone International Realty",
    slug: "harborstone-realty",
    tenantType: "brokerage",
    defaultTimezone: "America/New_York",
    defaultCurrency: "USD",
    productName: "Harborstone Concierge",
    assistantName: "Harbor AI",
  });

  await repository.updateBranding(brk.tenant.id, elenaId, {
    primaryColor: "#132A3A",
    accentColor: "#0F766E",
    customDomain: "concierge.harborstone.realty",
    hidePoweredBy: true,
  });

  await repository.addDirectMemberForSeed({
    tenantId: brk.tenant.id,
    userId: marcoId,
    role: "agent",
    invitedBy: elenaId,
  });
  await repository.addDirectMemberForSeed({
    tenantId: brk.tenant.id,
    userId: sophiaId,
    role: "viewer",
    invitedBy: elenaId,
  });

  await repository.recordUsage(brk.tenant.id, marcoId, {
    category: "ai_tokens",
    provider: "model_router",
    model: "reasoning-standard",
    quantity: 825000,
    inputTokens: 640000,
    outputTokens: 185000,
    estimatedCostUsdMicros: 6800000,
    idempotencyKey: "seed-brk-tokens",
    metadata: {},
  });
  await repository.recordUsage(brk.tenant.id, marcoId, {
    category: "voice_call_seconds",
    provider: "elevenlabs",
    model: "conversational-v1",
    quantity: 2940,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUsdMicros: 3720000,
    idempotencyKey: "seed-brk-voice",
    metadata: { callOutcome: "answered" },
  });
  await repository.appendAuditLog({
    tenantId: brk.tenant.id,
    actorType: "user",
    actorUserId: elenaId,
    action: "branding.updated",
    resourceType: "tenant_branding",
    resourceId: brk.tenant.id,
    approvalChannel: "ui",
    summary: "Updated white-label branding for Harborstone Concierge",
    metadata: { customDomain: "concierge.harborstone.realty" },
    ipAddress: null,
    userAgent: null,
    correlationId: "seed-003",
  });

  // Seed Phase 2 integrations, AI routing, and durable cloud events
  const mariaPage = await repository.createIntegration(ind.tenant.id, mariaId, {
    provider: "facebook_page",
    externalAccountId: "fb_page_maria_santos_01",
    displayName: "Maria Santos Realty — Official Page",
    scopes: ["pages_messaging", "pages_manage_metadata"],
    syncIntervalMinutes: 60,
    metadata: {},
  });
  await repository.updateIntegrationHealth(ind.tenant.id, mariaPage.id, {
    lastWebhookAt: new Date(Date.now() - 8 * 60 * 1000).toISOString(),
    lastSyncAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    lastSyncStatus: "ok",
  });

  const harborPage = await repository.createIntegration(brk.tenant.id, elenaId, {
    provider: "facebook_page",
    externalAccountId: "fb_page_harborstone_01",
    displayName: "Harborstone International Luxury",
    scopes: ["pages_messaging", "pages_manage_metadata"],
    syncIntervalMinutes: 30,
    metadata: {},
  });
  await repository.updateIntegrationHealth(brk.tenant.id, harborPage.id, {
    lastWebhookAt: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
    lastSyncAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    lastSyncStatus: "ok",
  });
  await repository.updateAiRoutingSettings(brk.tenant.id, elenaId, {
    escalateToReasoningOnUrgent: true,
  });

  const seededEvt = await repository.ingestCloudEvent({
    tenantId: ind.tenant.id,
    integrationId: mariaPage.id,
    source: "webhook",
    provider: "facebook_page",
    externalEventId: "m_seed_oakwood_01",
    eventType: "messenger.message_received",
    signatureVerified: true,
    occurredAt: "2026-12-08T06:30:00.000Z",
    payload: { mid: "m_seed_oakwood_01" },
    normalized: {
      externalAccountId: "fb_page_maria_santos_01",
      externalEventId: "m_seed_oakwood_01",
      eventType: "messenger.message_received",
      senderId: "psid_buyer_441",
      senderName: "Carlo Mendoza",
      text: "Hi, is the Oakwood 3BR still available? Looking to view tomorrow afternoon, cash buyer.",
      isEcho: false,
      referralPostId: "post_oakwood_3br",
      referralAdId: "ad_oakwood_q4",
      occurredAt: "2026-12-08T06:30:00.000Z",
      rawSnippet: {},
    },
    correlationId: "seed-evt-01",
  });

  await repository.updateCloudEventProcessing(
    ind.tenant.id,
    seededEvt.event.id,
    {
      status: "processed",
      attemptCount: 1,
      processedAt: "2026-12-08T06:30:02.000Z",
      triage: {
        classification: "high_intent_inquiry",
        urgency: "urgent",
        confidence: 0.96,
        summary:
          "Cash buyer Carlo Mendoza wants to schedule a viewing for Oakwood 3BR tomorrow afternoon.",
        propertyHint: "post_oakwood_3br",
        extractedQuestions: ["Is Oakwood 3BR still available?"],
        suggestedReplyDraft:
          "Hi Carlo! Let me confirm tomorrow afternoon's viewing slot for the Oakwood 3BR right away. Would 2:00 PM or 4:00 PM work better for you?",
        triageProvider: "cloudflare_workers_ai",
        triageModel: DEFAULT_WORKERS_AI_TRIAGE_MODEL,
        mainProvider: "openai",
        mainModel: DEFAULT_OPENAI_MAIN_MODEL,
        usedFallback: false,
        proactiveCallDecision: {
          shouldCall: true,
          fallbackChannel: "push_notification",
          reason: "eligible_for_proactive_call",
          permittedActions: {
            create_task: "pre_authorized",
            add_note: "pre_authorized",
            update_lead_status: "verbal_confirmation",
            send_customer_reply: "verbal_confirmation",
          },
          evaluatedLocalTime: "14:30",
        },
      },
    },
  );

  return {
    repository,
    users: { mariaId, elenaId, marcoId, sophiaId },
    tenants: {
      independentTenantId: ind.tenant.id,
      brokerageTenantId: brk.tenant.id,
    },
  };
}
