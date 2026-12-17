import type { SupabaseClient } from "@supabase/supabase-js";
import {
  toUtcBillingMonth,
  type AuditLogEntry,
  type CallActionPermissions,
  type CloudEvent,
  type CreateAuditLogInput,
  type CreateIntegrationInput,
  type CreateInvitationInput,
  type CreateTenantInput,
  type EventProcessingAttempt,
  type EventTriageRecord,
  type IntegrationProvider,
  type MonthlyUsageRollup,
  type NormalizedCloudEvent,
  type Permission,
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

function mapPgError(error: { code?: string; message: string }): RepositoryError {
  if (
    error.code === "40001" ||
    error.code === "40P01" ||
    error.code === "53300" ||
    error.code?.startsWith("08")
  ) {
    return new RepositoryError("TRANSIENT", error.message, true);
  }
  if (error.code === "23505") {
    // Postgres names the constraint and the clashing value, which would tell one tenant what another holds.
    return new RepositoryError("CONFLICT", "A record with these values already exists.");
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

/** The member's own profile on a tenant_memberships row, as a PostgREST embed. The result key stays "profiles". */
export const MEMBER_PROFILE_EMBED = "profiles!user_id";

export class SupabaseFoundationRepository implements FoundationRepository {
  constructor(private readonly client: SupabaseClient) {}

  async ensureProfile(input: {
    id: string;
    email: string;
    fullName?: string;
  }): Promise<Profile> {
    // Auth supplies the address. A returning provider must never rename a saved profile.
    const { data, error } = await this.client
      .from("profiles")
      .upsert({ id: input.id, email: input.email }, { onConflict: "id" })
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to upsert profile" });
    }
    if (data.full_name === "" && input.fullName) {
      const seeded = await this.client.from("profiles")
        .update({ full_name: input.fullName })
        .eq("id", input.id)
        .eq("full_name", "")
        .select("full_name,updated_at")
        .maybeSingle();
      if (seeded.error) throw mapPgError(seeded.error);
      if (seeded.data) Object.assign(data, seeded.data);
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

  /** Web signup only. Null means an active membership already exists. */
  async createFirstWorkspace(actorUserId: string, input: CreateTenantInput): Promise<string | null> {
    const { data, error } = await this.client.rpc("create_first_workspace", {
      p_user_id: actorUserId,
      p_slug: input.slug,
      p_name: input.name,
      p_tenant_type: input.tenantType,
      p_timezone: input.defaultTimezone,
      p_currency: input.defaultCurrency,
      p_product_name: input.productName ?? "CeCortex",
      p_assistant_name: input.assistantName ?? "Cece",
    });
    // During rollout PostgREST can be missing this RPC. A 42883 from a
    // different function inside it must still fail, as must all other errors.
    if (
      error?.code === "PGRST202" ||
      (error?.code === "42883" && /\bcreate_first_workspace\b/i.test(error.message))
    ) {
      // Match the RPC's active-membership guard even when a previous setup
      // stopped before creating branding and cannot appear in listUserTenants.
      const membership = await this.client
        .from("tenant_memberships")
        .select("tenant_id")
        .eq("user_id", actorUserId)
        .eq("status", "active")
        .limit(1);
      if (membership.error || !membership.data) {
        throw mapPgError(membership.error ?? { message: "Could not check workspace membership." });
      }
      if (membership.data.length) return null;

      // The legacy writes cannot share a transaction. Use the unique slug
      // constraint to stop racing signups before a second tenant is inserted.
      const seed = new TextEncoder().encode("first-workspace:" + actorUserId.toLowerCase());
      const digest = await crypto.subtle.digest("SHA-256", seed);
      const suffix = Array.from(new Uint8Array(digest, 0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
      const workspace = await this.createTenantWorkspace(actorUserId, { ...input, slug: `workspace-${suffix}` });
      return workspace.tenant.id;
    }
    if (error) throw mapPgError(error);
    if (data === null) return null;
    if (typeof data !== "string" || !data) {
      throw new RepositoryError("INTERNAL", "Expected a workspace id.");
    }
    return data;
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
          product_name: input.productName ?? "CeCortex",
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
      // tenant_memberships references profiles twice (user_id and invited_by), so the join names the member's
      // column; without it PostgREST refuses the request as ambiguous.
      .select(`*, ${MEMBER_PROFILE_EMBED}(id, email, full_name, avatar_url)`)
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

  private mapIntegration(row: Record<string, unknown>): TenantIntegration {
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      provider: row.provider as TenantIntegration["provider"],
      externalAccountId: String(row.external_account_id),
      displayName: String(row.display_name),
      status: row.status as TenantIntegration["status"],
      webhookSecretRef: row.webhook_secret_ref
        ? String(row.webhook_secret_ref)
        : null,
      scopes: (row.scopes as string[]) ?? [],
      tokenExpiresAt: row.token_expires_at ? String(row.token_expires_at) : null,
      syncIntervalMinutes: Number(row.sync_interval_minutes),
      lastWebhookAt: row.last_webhook_at ? String(row.last_webhook_at) : null,
      lastSyncAt: row.last_sync_at ? String(row.last_sync_at) : null,
      lastSyncStatus: row.last_sync_status
        ? (row.last_sync_status as TenantIntegration["lastSyncStatus"])
        : null,
      consecutiveFailures: Number(row.consecutive_failures ?? 0),
      lastErrorMessage: row.last_error_message
        ? String(row.last_error_message)
        : null,
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      createdBy: row.created_by ? String(row.created_by) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapCloudEvent(row: Record<string, unknown>): CloudEvent {
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      integrationId: row.integration_id ? String(row.integration_id) : null,
      source: row.source as CloudEvent["source"],
      provider: row.provider as IntegrationProvider,
      externalEventId: String(row.external_event_id),
      eventType: String(row.event_type),
      signatureVerified: Boolean(row.signature_verified),
      status: row.status as CloudEvent["status"],
      attemptCount: Number(row.attempt_count ?? 0),
      maxAttempts: Number(row.max_attempts ?? 5),
      nextRetryAt: row.next_retry_at ? String(row.next_retry_at) : null,
      occurredAt: String(row.occurred_at),
      receivedAt: String(row.received_at),
      processedAt: row.processed_at ? String(row.processed_at) : null,
      payload: (row.payload as Record<string, unknown>) ?? {},
      normalized: row.normalized as NormalizedCloudEvent,
      triage: (row.triage as EventTriageRecord | null) ?? null,
      lastError: row.last_error ? String(row.last_error) : null,
      correlationId: row.correlation_id ? String(row.correlation_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapAiRouting(row: Record<string, unknown>): TenantAiRoutingSettings {
    return {
      tenantId: String(row.tenant_id),
      triageProvider: row.triage_provider as TenantAiRoutingSettings["triageProvider"],
      triageModel: String(row.triage_model),
      mainProvider: row.main_provider as TenantAiRoutingSettings["mainProvider"],
      mainModel: String(row.main_model),
      reasoningModel: String(row.reasoning_model),
      embeddingProvider:
        row.embedding_provider as TenantAiRoutingSettings["embeddingProvider"],
      embeddingModel: String(row.embedding_model),
      enableWorkersAiFallback: Boolean(row.enable_workers_ai_fallback),
      escalateToReasoningOnUrgent: Boolean(row.escalate_to_reasoning_on_urgent),
      updatedBy: row.updated_by ? String(row.updated_by) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async createIntegration(
    tenantId: string,
    actorUserId: string,
    input: CreateIntegrationInput,
  ): Promise<TenantIntegration> {
    const { data, error } = await this.client
      .from("tenant_integrations")
      .insert({
        tenant_id: tenantId,
        provider: input.provider,
        external_account_id: input.externalAccountId,
        display_name: input.displayName,
        webhook_secret_ref: input.webhookSecretRef ?? null,
        scopes: input.scopes,
        token_expires_at: input.tokenExpiresAt ?? null,
        sync_interval_minutes: input.syncIntervalMinutes,
        metadata: input.metadata,
        created_by: actorUserId,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to create integration" });
    }
    return this.mapIntegration(data);
  }

  async listIntegrations(tenantId: string): Promise<TenantIntegration[]> {
    const { data, error } = await this.client
      .from("tenant_integrations")
      .select("*")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false });
    if (error) throw mapPgError(error);
    return (data ?? []).map((row) => this.mapIntegration(row));
  }

  async getIntegrationById(
    tenantId: string,
    integrationId: string,
  ): Promise<TenantIntegration | null> {
    const { data, error } = await this.client
      .from("tenant_integrations")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("id", integrationId)
      .maybeSingle();
    if (error) throw mapPgError(error);
    return data ? this.mapIntegration(data) : null;
  }

  async getIntegrationForWebhook(integrationId: string): Promise<TenantIntegration | null> {
    const { data, error } = await this.client
      .from("tenant_integrations")
      .select("*")
      .eq("id", integrationId)
      .neq("status", "disconnected")
      .maybeSingle();
    if (error) throw mapPgError(error);
    return data ? this.mapIntegration(data) : null;
  }

  async findActiveIntegrationByExternalAccount(
    provider: IntegrationProvider,
    externalAccountId: string,
  ): Promise<TenantIntegration | null> {
    const { data, error } = await this.client
      .from("tenant_integrations")
      .select("*")
      .eq("provider", provider)
      .eq("external_account_id", externalAccountId)
      .neq("status", "disconnected")
      .maybeSingle();
    if (error) throw mapPgError(error);
    return data ? this.mapIntegration(data) : null;
  }

  async updateIntegrationHealth(
    tenantId: string,
    integrationId: string,
    input: UpdateIntegrationHealthInput,
  ): Promise<TenantIntegration | null> {
    const patch: Record<string, unknown> = {};
    if (input.status !== undefined) patch.status = input.status;
    if (input.lastWebhookAt !== undefined) patch.last_webhook_at = input.lastWebhookAt;
    if (input.lastSyncAt !== undefined) patch.last_sync_at = input.lastSyncAt;
    if (input.lastSyncStatus !== undefined) patch.last_sync_status = input.lastSyncStatus;
    if (input.consecutiveFailures !== undefined) {
      patch.consecutive_failures = input.consecutiveFailures;
    }
    if (input.lastErrorMessage !== undefined) {
      patch.last_error_message = input.lastErrorMessage;
    }

    const { data, error } = await this.client
      .from("tenant_integrations")
      .update(patch)
      .eq("tenant_id", tenantId)
      .eq("id", integrationId)
      .select("*")
      .maybeSingle();
    if (error) throw mapPgError(error);
    return data ? this.mapIntegration(data) : null;
  }

  async listExpiringIntegrations(
    withinHours: number,
  ): Promise<TenantIntegration[]> {
    const cutoff = new Date(Date.now() + withinHours * 3600 * 1000).toISOString();
    const { data, error } = await this.client
      .from("tenant_integrations")
      .select("*")
      .neq("status", "disconnected")
      .not("token_expires_at", "is", null)
      .lte("token_expires_at", cutoff);
    if (error) throw mapPgError(error);
    return (data ?? []).map((row) => this.mapIntegration(row));
  }

  async ingestCloudEvent(
    input: IngestCloudEventInput,
  ): Promise<IngestCloudEventResult> {
    const { data, error } = await this.client
      .from("cloud_events")
      .insert({
        tenant_id: input.tenantId,
        integration_id: input.integrationId,
        source: input.source,
        provider: input.provider,
        external_account_id: input.normalized.externalAccountId,
        external_event_id: input.externalEventId,
        event_type: input.eventType,
        signature_verified: input.signatureVerified,
        occurred_at: input.occurredAt,
        payload: input.payload,
        normalized: input.normalized,
        correlation_id: input.correlationId,
      })
      .select("*")
      .single();

    if (error?.code === "23505") {
      const { data: existing, error: lookupError } = await this.client
        .from("cloud_events")
        .select("*")
        .eq("tenant_id", input.tenantId)
        .eq("provider", input.provider)
        .eq("external_account_id", input.normalized.externalAccountId)
        .eq("external_event_id", input.externalEventId)
        .single();
      if (lookupError || !existing) {
        throw mapPgError(
          lookupError ?? { message: "Failed to load deduplicated cloud event" },
        );
      }
      return { event: this.mapCloudEvent(existing), deduplicated: true };
    }

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to persist cloud event" });
    }
    return { event: this.mapCloudEvent(data), deduplicated: false };
  }

  async getCloudEvent(
    tenantId: string,
    eventId: string,
  ): Promise<CloudEvent | null> {
    const { data, error } = await this.client
      .from("cloud_events")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("id", eventId)
      .maybeSingle();
    if (error) throw mapPgError(error);
    return data ? this.mapCloudEvent(data) : null;
  }

  async listCloudEvents(tenantId: string, limit = 50): Promise<CloudEvent[]> {
    const { data, error } = await this.client
      .from("cloud_events")
      .select("*")
      .eq("tenant_id", tenantId)
      .order("received_at", { ascending: false })
      .limit(limit);
    if (error) throw mapPgError(error);
    return (data ?? []).map((row) => this.mapCloudEvent(row));
  }

  async updateCloudEventProcessing(
    tenantId: string,
    eventId: string,
    input: UpdateCloudEventProcessingInput,
  ): Promise<CloudEvent | null> {
    const patch: Record<string, unknown> = { status: input.status };
    if (input.attemptCount !== undefined) patch.attempt_count = input.attemptCount;
    if (input.nextRetryAt !== undefined) patch.next_retry_at = input.nextRetryAt;
    if (input.processedAt !== undefined) patch.processed_at = input.processedAt;
    if (input.triage !== undefined) patch.triage = input.triage;
    if (input.lastError !== undefined) patch.last_error = input.lastError;

    let query = this.client
      .from("cloud_events")
      .update(patch)
      .eq("tenant_id", tenantId)
      .eq("id", eventId);
    if (input.expected) {
      query = query
        .eq("status", input.expected.status)
        .eq("attempt_count", input.expected.attemptCount)
        .eq("updated_at", input.expected.updatedAt);
    }
    const { data, error } = await query.select("*").maybeSingle();
    if (error) throw mapPgError(error);
    if (!data && input.expected) return null;
    if (!data) throw new RepositoryError("NOT_FOUND", "Cloud event not found.");
    return this.mapCloudEvent(data);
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
    const { data, error } = await this.client
      .from("event_processing_attempts")
      .insert({
        tenant_id: input.tenantId,
        event_id: input.eventId,
        attempt_number: input.attemptNumber,
        stage: input.stage,
        outcome: input.outcome,
        ai_provider: input.aiProvider,
        ai_model: input.aiModel,
        duration_ms: input.durationMs,
        error_message: input.errorMessage,
        details: input.details,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw mapPgError(error ?? { message: "Failed to append event attempt" });
    }
    return {
      id: Number(data.id),
      tenantId: String(data.tenant_id),
      eventId: String(data.event_id),
      attemptNumber: Number(data.attempt_number),
      stage: data.stage as EventProcessingAttempt["stage"],
      outcome: data.outcome as EventProcessingAttempt["outcome"],
      aiProvider: data.ai_provider
        ? (data.ai_provider as EventProcessingAttempt["aiProvider"])
        : null,
      aiModel: data.ai_model ? String(data.ai_model) : null,
      durationMs: Number(data.duration_ms),
      errorMessage: data.error_message ? String(data.error_message) : null,
      details: (data.details as Record<string, unknown>) ?? {},
      createdAt: String(data.created_at),
    };
  }

  async listEventProcessingAttempts(
    tenantId: string,
    eventId: string,
  ): Promise<EventProcessingAttempt[]> {
    const { data, error } = await this.client
      .from("event_processing_attempts")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("event_id", eventId)
      .order("attempt_number", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw mapPgError(error);
    return (data ?? []).map((row) => ({
      id: Number(row.id),
      tenantId: String(row.tenant_id),
      eventId: String(row.event_id),
      attemptNumber: Number(row.attempt_number),
      stage: row.stage as EventProcessingAttempt["stage"],
      outcome: row.outcome as EventProcessingAttempt["outcome"],
      aiProvider: row.ai_provider
        ? (row.ai_provider as EventProcessingAttempt["aiProvider"])
        : null,
      aiModel: row.ai_model ? String(row.ai_model) : null,
      durationMs: Number(row.duration_ms),
      errorMessage: row.error_message ? String(row.error_message) : null,
      details: (row.details as Record<string, unknown>) ?? {},
      createdAt: String(row.created_at),
    }));
  }

  async listRetryDueEvents(
    nowStr: string,
    limit = 25,
  ): Promise<CloudEvent[]> {
    const cutoff = cloudEventRetryCutoffs(nowStr);
    const { data, error } = await this.client
      .from("cloud_events")
      .select("*")
      .or([
        `and(status.eq.failed,next_retry_at.lte.${cutoff.failed})`,
        `and(status.eq.pending,updated_at.lte.${cutoff.pending})`,
        `and(status.in.(queued,processing),updated_at.lte.${cutoff.inFlight})`,
      ].join(","))
      .order("updated_at", { ascending: true })
      .limit(limit);
    if (error) throw mapPgError(error);
    return (data ?? []).map((row) => this.mapCloudEvent(row));
  }

  async getAiRoutingSettings(
    tenantId: string,
  ): Promise<TenantAiRoutingSettings> {
    const { data, error } = await this.client
      .from("tenant_ai_routing_settings")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) throw mapPgError(error);
    if (data) return this.mapAiRouting(data);

    const { data: created, error: createError } = await this.client
      .from("tenant_ai_routing_settings")
      .insert({ tenant_id: tenantId })
      .select("*")
      .single();
    if (createError || !created) {
      throw mapPgError(
        createError ?? { message: "Failed to initialize AI routing settings" },
      );
    }
    return this.mapAiRouting(created);
  }

  async updateAiRoutingSettings(
    tenantId: string,
    actorUserId: string,
    input: UpdateAiRoutingSettingsInput,
  ): Promise<TenantAiRoutingSettings> {
    const patch: Record<string, unknown> = { updated_by: actorUserId };
    if (input.triageProvider !== undefined) {
      patch.triage_provider = input.triageProvider;
    }
    if (input.triageModel !== undefined) patch.triage_model = input.triageModel;
    if (input.mainProvider !== undefined) patch.main_provider = input.mainProvider;
    if (input.mainModel !== undefined) patch.main_model = input.mainModel;
    if (input.reasoningModel !== undefined) {
      patch.reasoning_model = input.reasoningModel;
    }
    if (input.embeddingProvider !== undefined) {
      patch.embedding_provider = input.embeddingProvider;
    }
    if (input.embeddingModel !== undefined) {
      patch.embedding_model = input.embeddingModel;
    }
    if (input.enableWorkersAiFallback !== undefined) {
      patch.enable_workers_ai_fallback = input.enableWorkersAiFallback;
    }
    if (input.escalateToReasoningOnUrgent !== undefined) {
      patch.escalate_to_reasoning_on_urgent = input.escalateToReasoningOnUrgent;
    }

    const { data, error } = await this.client
      .from("tenant_ai_routing_settings")
      .update(patch)
      .eq("tenant_id", tenantId)
      .select("*")
      .single();
    if (error || !data) {
      throw mapPgError(
        error ?? { message: "Failed to update AI routing settings" },
      );
    }
    return this.mapAiRouting(data);
  }
}
