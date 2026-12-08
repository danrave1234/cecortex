import type { SupabaseClient } from "@supabase/supabase-js";
import {
  toUtcBillingMonth,
  type AuditLogEntry,
  type CallActionPermissions,
  type CreateAuditLogInput,
  type CreateInvitationInput,
  type CreateTenantInput,
  type MonthlyUsageRollup,
  type Permission,
  type Profile,
  type RecordUsageInput,
  type Tenant,
  type TenantAssistantSettings,
  type TenantBranding,
  type TenantInvitation,
  type TenantMembership,
  type TenantQuota,
  type UpdateAssistantSettingsInput,
  type UpdateBrandingInput,
  type UpdateDeliveryPreferencesInput,
  type UpdateMemberInput,
  type UsageLedgerEntry,
  type UserDeliveryPreferences,
} from "@cecortex/domain";
import {
  RepositoryError,
  type FoundationRepository,
  type RecordUsageResult,
  type TenantMemberWithProfile,
  type TenantOverview,
} from "./repository.js";

function mapPgError(error: { code?: string; message: string }): RepositoryError {
  if (error.code === "23505") {
    return new RepositoryError("CONFLICT", error.message);
  }
  if (error.code === "23514") {
    return new RepositoryError("INVALID_STATE", error.message);
  }
  if (error.code === "42501") {
    return new RepositoryError("FORBIDDEN", error.message);
  }
  if (error.code === "PGRST116") {
    return new RepositoryError("NOT_FOUND", error.message);
  }
  return new RepositoryError("INTERNAL", error.message);
}

function mapTenant(row: Record<string, unknown>): Tenant {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    tenantType: row.tenant_type as Tenant["tenantType"],
    status: row.status as Tenant["status"],
    defaultTimezone: String(row.default_timezone),
    defaultCurrency: String(row.default_currency),
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapMembership(row: Record<string, unknown>): TenantMembership {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    userId: String(row.user_id),
    role: row.role as TenantMembership["role"],
    status: row.status as TenantMembership["status"],
    grantedPermissions: (row.granted_permissions as Permission[]) ?? [],
    revokedPermissions: (row.revoked_permissions as Permission[]) ?? [],
    invitedBy: row.invited_by ? String(row.invited_by) : null,
    joinedAt: row.joined_at ? String(row.joined_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapBranding(row: Record<string, unknown>): TenantBranding {
  return {
    tenantId: String(row.tenant_id),
    productName: String(row.product_name),
    logoUrl: row.logo_url ? String(row.logo_url) : null,
    faviconUrl: row.favicon_url ? String(row.favicon_url) : null,
    primaryColor: String(row.primary_color),
    accentColor: String(row.accent_color),
    customDomain: row.custom_domain ? String(row.custom_domain) : null,
    customDomainVerifiedAt: row.custom_domain_verified_at
      ? String(row.custom_domain_verified_at)
      : null,
    hidePoweredBy: Boolean(row.hide_powered_by),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapAssistant(row: Record<string, unknown>): TenantAssistantSettings {
  return {
    tenantId: String(row.tenant_id),
    assistantName: String(row.assistant_name),
    communicationStyle:
      row.communication_style as TenantAssistantSettings["communicationStyle"],
    defaultLanguage: String(row.default_language),
    customInstructions: String(row.custom_instructions ?? ""),
    voiceProvider:
      row.voice_provider as TenantAssistantSettings["voiceProvider"],
    voiceId: row.voice_id ? String(row.voice_id) : null,
    speakingRate: Number(row.speaking_rate),
    requireApprovalForOutbound: Boolean(row.require_approval_for_outbound),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapQuota(row: Record<string, unknown>): TenantQuota {
  return {
    tenantId: String(row.tenant_id),
    planTier: row.plan_tier as TenantQuota["planTier"],
    monthlyAiTokensLimit: Number(row.monthly_ai_tokens_limit),
    monthlyVoiceCallSecondsLimit: Number(row.monthly_voice_call_seconds_limit),
    monthlyEventsLimit: Number(row.monthly_events_limit),
    monthlyBudgetUsdMicros: Number(row.monthly_budget_usd_micros),
    alertThresholdPercent: Number(row.alert_threshold_percent),
    hardStopOnLimit: Boolean(row.hard_stop_on_limit),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapDeliveryPrefs(row: Record<string, unknown>): UserDeliveryPreferences {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    userId: String(row.user_id),
    timezone: String(row.timezone),
    quietHoursEnabled: Boolean(row.quiet_hours_enabled),
    quietHoursStart: String(row.quiet_hours_start),
    quietHoursEnd: String(row.quiet_hours_end),
    pushEnabled: Boolean(row.push_enabled),
    digestFrequency:
      row.digest_frequency as UserDeliveryPreferences["digestFrequency"],
    proactiveCallsEnabled: Boolean(row.proactive_calls_enabled),
    callMinUrgency:
      row.call_min_urgency as UserDeliveryPreferences["callMinUrgency"],
    callCooldownSeconds: Number(row.call_cooldown_seconds),
    callAllowedCategories: (row.call_allowed_categories as string[]) ?? [],
    callActionPermissions: row.call_action_permissions as CallActionPermissions,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SupabaseFoundationRepository implements FoundationRepository {
  constructor(private readonly client: SupabaseClient) {}

  async ensureProfile(input: {
    id: string;
    email: string;
    fullName?: string;
  }): Promise<Profile> {
    const { data, error } = await this.client
      .from("profiles")
      .upsert(
        {
          id: input.id,
          email: input.email,
          full_name: input.fullName ?? "",
        },
        { onConflict: "id" },
      )
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to upsert profile" });
    }
    return {
      id: String(data.id),
      email: String(data.email),
      fullName: String(data.full_name),
      avatarUrl: data.avatar_url ? String(data.avatar_url) : null,
      preferredLocale: String(data.preferred_locale),
      createdAt: String(data.created_at),
      updatedAt: String(data.updated_at),
    };
  }

  async createTenantWorkspace(
    actorUserId: string,
    input: CreateTenantInput,
  ): Promise<TenantOverview> {
    const { data: tenantRow, error: tenantError } = await this.client
      .from("tenants")
      .insert({
        slug: input.slug,
        name: input.name,
        tenant_type: input.tenantType,
        default_timezone: input.defaultTimezone,
        default_currency: input.defaultCurrency,
        created_by: actorUserId,
      })
      .select("*")
      .single();

    if (tenantError || !tenantRow) {
      throw mapPgError(tenantError ?? { message: "Failed to create tenant" });
    }
    const tenant = mapTenant(tenantRow);

    const { data: membershipRow, error: memError } = await this.client
      .from("tenant_memberships")
      .insert({
        tenant_id: tenant.id,
        user_id: actorUserId,
        role: "owner",
        status: "active",
        joined_at: new Date().toISOString(),
      })
      .select("*")
      .single();
    if (memError || !membershipRow) {
      throw mapPgError(memError ?? { message: "Failed to create owner membership" });
    }

    const [brandingRes, assistantRes, quotaRes] = await Promise.all([
      this.client
        .from("tenant_branding")
        .insert({
          tenant_id: tenant.id,
          product_name: input.productName ?? "CeCortex Realty",
          updated_by: actorUserId,
        })
        .select("*")
        .single(),
      this.client
        .from("tenant_assistant_settings")
        .insert({
          tenant_id: tenant.id,
          assistant_name: input.assistantName ?? "Cece",
          updated_by: actorUserId,
        })
        .select("*")
        .single(),
      this.client
        .from("tenant_quotas")
        .insert({
          tenant_id: tenant.id,
          plan_tier: "starter",
          updated_by: actorUserId,
        })
        .select("*")
        .single(),
    ]);

    if (brandingRes.error || !brandingRes.data) {
      throw mapPgError(brandingRes.error ?? { message: "Failed to create branding" });
    }
    if (assistantRes.error || !assistantRes.data) {
      throw mapPgError(assistantRes.error ?? { message: "Failed to create assistant" });
    }
    if (quotaRes.error || !quotaRes.data) {
      throw mapPgError(quotaRes.error ?? { message: "Failed to create quota" });
    }

    await this.client.from("user_delivery_preferences").upsert(
      {
        tenant_id: tenant.id,
        user_id: actorUserId,
        timezone: input.defaultTimezone,
      },
      { onConflict: "tenant_id,user_id" },
    );

    const monthlyUsage = await this.getMonthlyUsageRollup(
      tenant.id,
      toUtcBillingMonth(),
    );

    return {
      tenant,
      membership: mapMembership(membershipRow),
      branding: mapBranding(brandingRes.data),
      assistant: mapAssistant(assistantRes.data),
      quota: mapQuota(quotaRes.data),
      monthlyUsage,
    };
  }

  async listUserTenants(userId: string): Promise<
    Array<{
      tenant: Tenant;
      membership: TenantMembership;
      branding: TenantBranding;
    }>
  > {
    const { data, error } = await this.client
      .from("tenant_memberships")
      .select("*, tenants(*, tenant_branding(*))")
      .eq("user_id", userId)
      .eq("status", "active");

    if (error) {
      throw mapPgError(error);
    }

    const items: Array<{
      tenant: Tenant;
      membership: TenantMembership;
      branding: TenantBranding;
    }> = [];

    for (const row of data ?? []) {
      const tenantData = row.tenants as Record<string, unknown> | null;
      if (!tenantData) continue;
      const brandingData = tenantData.tenant_branding as Record<string, unknown> | null;
      if (!brandingData) continue;
      items.push({
        tenant: mapTenant(tenantData),
        membership: mapMembership(row),
        branding: mapBranding(brandingData),
      });
    }
    return items;
  }

  async getMembership(
    tenantId: string,
    userId: string,
  ): Promise<TenantMembership | null> {
    const { data, error } = await this.client
      .from("tenant_memberships")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      throw mapPgError(error);
    }
    return data ? mapMembership(data) : null;
  }

  async getTenantById(tenantId: string): Promise<Tenant | null> {
    const { data, error } = await this.client
      .from("tenants")
      .select("*")
      .eq("id", tenantId)
      .maybeSingle();

    if (error) {
      throw mapPgError(error);
    }
    return data ? mapTenant(data) : null;
  }

  async getTenantOverview(
    tenantId: string,
    userId: string,
  ): Promise<TenantOverview | null> {
    const membership = await this.getMembership(tenantId, userId);
    if (!membership || membership.status !== "active") {
      return null;
    }

    const [tenantRes, brandingRes, assistantRes, quotaRes] = await Promise.all([
      this.client.from("tenants").select("*").eq("id", tenantId).maybeSingle(),
      this.client
        .from("tenant_branding")
        .select("*")
        .eq("tenant_id", tenantId)
        .maybeSingle(),
      this.client
        .from("tenant_assistant_settings")
        .select("*")
        .eq("tenant_id", tenantId)
        .maybeSingle(),
      this.client
        .from("tenant_quotas")
        .select("*")
        .eq("tenant_id", tenantId)
        .maybeSingle(),
    ]);

    if (
      !tenantRes.data ||
      !brandingRes.data ||
      !assistantRes.data ||
      !quotaRes.data
    ) {
      return null;
    }

    const monthlyUsage = await this.getMonthlyUsageRollup(
      tenantId,
      toUtcBillingMonth(),
    );

    return {
      tenant: mapTenant(tenantRes.data),
      membership,
      branding: mapBranding(brandingRes.data),
      assistant: mapAssistant(assistantRes.data),
      quota: mapQuota(quotaRes.data),
      monthlyUsage,
    };
  }

  async listTenantMembers(tenantId: string): Promise<TenantMemberWithProfile[]> {
    const { data, error } = await this.client
      .from("tenant_memberships")
      .select("*, profiles(id, email, full_name, avatar_url)")
      .eq("tenant_id", tenantId);

    if (error) {
      throw mapPgError(error);
    }

    return (data ?? []).map((row) => {
      const profile = (row.profiles ?? {}) as Record<string, unknown>;
      return {
        ...mapMembership(row),
        profile: {
          id: String(profile.id ?? row.user_id),
          email: String(profile.email ?? ""),
          fullName: String(profile.full_name ?? ""),
          avatarUrl: profile.avatar_url ? String(profile.avatar_url) : null,
        },
      };
    });
  }

  async createInvitation(
    tenantId: string,
    actorUserId: string,
    input: CreateInvitationInput,
    tokenHash: string,
  ): Promise<TenantInvitation> {
    const expiresAt = new Date(
      Date.now() + input.expiresInHours * 3600 * 1000,
    ).toISOString();

    const { data, error } = await this.client
      .from("tenant_invitations")
      .insert({
        tenant_id: tenantId,
        email: input.email.toLowerCase(),
        role: input.role,
        token_hash: tokenHash,
        invited_by: actorUserId,
        expires_at: expiresAt,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to create invitation" });
    }

    return {
      id: String(data.id),
      tenantId: String(data.tenant_id),
      email: String(data.email),
      role: data.role as TenantInvitation["role"],
      status: data.status as TenantInvitation["status"],
      invitedBy: data.invited_by ? String(data.invited_by) : null,
      expiresAt: String(data.expires_at),
      acceptedAt: data.accepted_at ? String(data.accepted_at) : null,
      createdAt: String(data.created_at),
      updatedAt: String(data.updated_at),
    };
  }

  async updateMembership(
    tenantId: string,
    targetUserId: string,
    input: UpdateMemberInput,
  ): Promise<TenantMembership> {
    const patch: Record<string, unknown> = {};
    if (input.role !== undefined) patch.role = input.role;
    if (input.status !== undefined) patch.status = input.status;
    if (input.grantedPermissions !== undefined) {
      patch.granted_permissions = input.grantedPermissions;
    }
    if (input.revokedPermissions !== undefined) {
      patch.revoked_permissions = input.revokedPermissions;
    }

    const { data, error } = await this.client
      .from("tenant_memberships")
      .update(patch)
      .eq("tenant_id", tenantId)
      .eq("user_id", targetUserId)
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to update membership" });
    }
    return mapMembership(data);
  }

  async updateBranding(
    tenantId: string,
    actorUserId: string,
    input: UpdateBrandingInput,
  ): Promise<TenantBranding> {
    const patch: Record<string, unknown> = { updated_by: actorUserId };
    if (input.productName !== undefined) patch.product_name = input.productName;
    if (input.logoUrl !== undefined) patch.logo_url = input.logoUrl;
    if (input.faviconUrl !== undefined) patch.favicon_url = input.faviconUrl;
    if (input.primaryColor !== undefined) patch.primary_color = input.primaryColor;
    if (input.accentColor !== undefined) patch.accent_color = input.accentColor;
    if (input.customDomain !== undefined) patch.custom_domain = input.customDomain;
    if (input.hidePoweredBy !== undefined) {
      patch.hide_powered_by = input.hidePoweredBy;
    }

    const { data, error } = await this.client
      .from("tenant_branding")
      .update(patch)
      .eq("tenant_id", tenantId)
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to update branding" });
    }
    return mapBranding(data);
  }

  async updateAssistantSettings(
    tenantId: string,
    actorUserId: string,
    input: UpdateAssistantSettingsInput,
  ): Promise<TenantAssistantSettings> {
    const patch: Record<string, unknown> = { updated_by: actorUserId };
    if (input.assistantName !== undefined) {
      patch.assistant_name = input.assistantName;
    }
    if (input.communicationStyle !== undefined) {
      patch.communication_style = input.communicationStyle;
    }
    if (input.defaultLanguage !== undefined) {
      patch.default_language = input.defaultLanguage;
    }
    if (input.customInstructions !== undefined) {
      patch.custom_instructions = input.customInstructions;
    }
    if (input.voiceProvider !== undefined) {
      patch.voice_provider = input.voiceProvider;
    }
    if (input.voiceId !== undefined) patch.voice_id = input.voiceId;
    if (input.speakingRate !== undefined) patch.speaking_rate = input.speakingRate;
    if (input.requireApprovalForOutbound !== undefined) {
      patch.require_approval_for_outbound = input.requireApprovalForOutbound;
    }

    const { data, error } = await this.client
      .from("tenant_assistant_settings")
      .update(patch)
      .eq("tenant_id", tenantId)
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to update assistant settings" });
    }
    return mapAssistant(data);
  }

  async getUserDeliveryPreferences(
    tenantId: string,
    userId: string,
  ): Promise<UserDeliveryPreferences> {
    const { data, error } = await this.client
      .from("user_delivery_preferences")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      throw mapPgError(error);
    }
    if (data) {
      return mapDeliveryPrefs(data);
    }

    const { data: created, error: createError } = await this.client
      .from("user_delivery_preferences")
      .insert({ tenant_id: tenantId, user_id: userId })
      .select("*")
      .single();

    if (createError || !created) {
      throw mapPgError(
        createError ?? { message: "Failed to initialize delivery preferences" },
      );
    }
    return mapDeliveryPrefs(created);
  }

  async upsertUserDeliveryPreferences(
    tenantId: string,
    userId: string,
    input: UpdateDeliveryPreferencesInput,
  ): Promise<UserDeliveryPreferences> {
    const current = await this.getUserDeliveryPreferences(tenantId, userId);

    const { data, error } = await this.client
      .from("user_delivery_preferences")
      .update({
        timezone: input.timezone ?? current.timezone,
        quiet_hours_enabled: input.quietHoursEnabled ?? current.quietHoursEnabled,
        quiet_hours_start: input.quietHoursStart ?? current.quietHoursStart,
        quiet_hours_end: input.quietHoursEnd ?? current.quietHoursEnd,
        push_enabled: input.pushEnabled ?? current.pushEnabled,
        digest_frequency: input.digestFrequency ?? current.digestFrequency,
        proactive_calls_enabled:
          input.proactiveCallsEnabled ?? current.proactiveCallsEnabled,
        call_min_urgency: input.callMinUrgency ?? current.callMinUrgency,
        call_cooldown_seconds:
          input.callCooldownSeconds ?? current.callCooldownSeconds,
        call_allowed_categories:
          input.callAllowedCategories ?? current.callAllowedCategories,
        call_action_permissions: {
          ...current.callActionPermissions,
          ...(input.callActionPermissions ?? {}),
        },
      })
      .eq("tenant_id", tenantId)
      .eq("user_id", userId)
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(
        error ?? { message: "Failed to update delivery preferences" },
      );
    }
    return mapDeliveryPrefs(data);
  }

  async getTenantQuota(tenantId: string): Promise<TenantQuota | null> {
    const { data, error } = await this.client
      .from("tenant_quotas")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (error) {
      throw mapPgError(error);
    }
    return data ? mapQuota(data) : null;
  }

  async recordUsage(
    tenantId: string,
    actorUserId: string | null,
    input: RecordUsageInput,
  ): Promise<RecordUsageResult> {
    const occurredAt = input.occurredAt ?? new Date().toISOString();
    const billingMonth = toUtcBillingMonth(new Date(occurredAt));

    const { data, error } = await this.client
      .from("usage_ledger")
      .insert({
        tenant_id: tenantId,
        actor_user_id: actorUserId,
        category: input.category,
        provider: input.provider,
        model: input.model ?? null,
        quantity: input.quantity,
        input_tokens: input.inputTokens,
        output_tokens: input.outputTokens,
        estimated_cost_usd_micros: input.estimatedCostUsdMicros,
        idempotency_key: input.idempotencyKey,
        correlation_id: input.correlationId ?? null,
        metadata: input.metadata,
        occurred_at: occurredAt,
        billing_month: billingMonth,
      })
      .select("*")
      .single();

    if (error?.code === "23505") {
      const { data: existing, error: lookupError } = await this.client
        .from("usage_ledger")
        .select("*")
        .eq("tenant_id", tenantId)
        .eq("idempotency_key", input.idempotencyKey)
        .single();
      if (lookupError || !existing) {
        throw mapPgError(
          lookupError ?? { message: "Failed to retrieve deduplicated usage row" },
        );
      }
      return { entry: this.mapUsageRow(existing), deduplicated: true };
    }

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to record usage" });
    }
    return { entry: this.mapUsageRow(data), deduplicated: false };
  }

  private mapUsageRow(row: Record<string, unknown>): UsageLedgerEntry {
    return {
      id: Number(row.id),
      tenantId: String(row.tenant_id),
      actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
      category: row.category as UsageLedgerEntry["category"],
      provider: String(row.provider),
      model: row.model ? String(row.model) : null,
      quantity: Number(row.quantity),
      inputTokens: Number(row.input_tokens),
      outputTokens: Number(row.output_tokens),
      estimatedCostUsdMicros: Number(row.estimated_cost_usd_micros),
      idempotencyKey: String(row.idempotency_key),
      correlationId: row.correlation_id ? String(row.correlation_id) : null,
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      occurredAt: String(row.occurred_at),
      billingMonth: String(row.billing_month),
    };
  }

  async getMonthlyUsageRollup(
    tenantId: string,
    billingMonth: string,
  ): Promise<MonthlyUsageRollup> {
    const { data, error } = await this.client
      .rpc("get_tenant_monthly_usage", {
        p_tenant_id: tenantId,
        p_billing_month: billingMonth,
      })
      .single();

    if (error) {
      throw mapPgError(error);
    }

    const row = (data ?? {}) as Record<string, unknown>;
    return {
      billingMonth: String(row.billing_month ?? billingMonth),
      aiTokens: Number(row.ai_tokens ?? 0),
      voiceCallSeconds: Number(row.voice_call_seconds ?? 0),
      webhookEvents: Number(row.webhook_events ?? 0),
      ttsCharacters: Number(row.tts_characters ?? 0),
      pushNotifications: Number(row.push_notifications ?? 0),
      estimatedCostUsdMicros: Number(row.estimated_cost_usd_micros ?? 0),
    };
  }

  async appendAuditLog(input: CreateAuditLogInput): Promise<AuditLogEntry> {
    const { data, error } = await this.client
      .from("audit_logs")
      .insert({
        tenant_id: input.tenantId,
        actor_type: input.actorType,
        actor_user_id: input.actorUserId,
        action: input.action,
        resource_type: input.resourceType,
        resource_id: input.resourceId,
        approval_channel: input.approvalChannel,
        summary: input.summary,
        metadata: input.metadata,
        ip_address: input.ipAddress,
        user_agent: input.userAgent,
        correlation_id: input.correlationId,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to append audit log" });
    }

    return {
      id: Number(data.id),
      tenantId: String(data.tenant_id),
      actorType: data.actor_type as AuditLogEntry["actorType"],
      actorUserId: data.actor_user_id ? String(data.actor_user_id) : null,
      action: String(data.action),
      resourceType: String(data.resource_type),
      resourceId: data.resource_id ? String(data.resource_id) : null,
      approvalChannel: data.approval_channel
        ? (data.approval_channel as AuditLogEntry["approvalChannel"])
        : null,
      summary: String(data.summary ?? ""),
      metadata: (data.metadata as Record<string, unknown>) ?? {},
      ipAddress: data.ip_address ? String(data.ip_address) : null,
      userAgent: data.user_agent ? String(data.user_agent) : null,
      correlationId: data.correlation_id ? String(data.correlation_id) : null,
      createdAt: String(data.created_at),
    };
  }

  async listAuditLogs(tenantId: string, limit = 50): Promise<AuditLogEntry[]> {
    const { data, error } = await this.client
      .from("audit_logs")
      .select("*")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit);

    if (error) {
      throw mapPgError(error);
    }

    return (data ?? []).map((row) => ({
      id: Number(row.id),
      tenantId: String(row.tenant_id),
      actorType: row.actor_type as AuditLogEntry["actorType"],
      actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
      action: String(row.action),
      resourceType: String(row.resource_type),
      resourceId: row.resource_id ? String(row.resource_id) : null,
      approvalChannel: row.approval_channel
        ? (row.approval_channel as AuditLogEntry["approvalChannel"])
        : null,
      summary: String(row.summary ?? ""),
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      ipAddress: row.ip_address ? String(row.ip_address) : null,
      userAgent: row.user_agent ? String(row.user_agent) : null,
      correlationId: row.correlation_id ? String(row.correlation_id) : null,
      createdAt: String(row.created_at),
    }));
  }
}
