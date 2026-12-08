import type {
  AuditLogEntry,
  CreateAuditLogInput,
  CreateInvitationInput,
  CreateTenantInput,
  MonthlyUsageRollup,
  Profile,
  RecordUsageInput,
  Tenant,
  TenantAssistantSettings,
  TenantBranding,
  TenantInvitation,
  TenantMembership,
  TenantQuota,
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
    | "INTERNAL";

  constructor(
    code: RepositoryError["code"],
    message: string,
  ) {
    super(message);
    this.name = "RepositoryError";
    this.code = code;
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
}
