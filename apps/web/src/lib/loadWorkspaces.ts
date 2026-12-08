import {
  createSeededMemoryRepository,
  type FoundationRepository,
  type TenantMemberWithProfile,
} from "@cecortex/db";
import type {
  AuditLogEntry,
  CloudEvent,
  MonthlyUsageRollup,
  Tenant,
  TenantAiRoutingSettings,
  TenantAssistantSettings,
  TenantBranding,
  TenantIntegration,
  TenantQuota,
  UserDeliveryPreferences,
} from "@cecortex/domain";

export interface WorkspaceSnapshot {
  tenant: Tenant;
  branding: TenantBranding;
  assistant: TenantAssistantSettings;
  members: TenantMemberWithProfile[];
  preferences: UserDeliveryPreferences;
  quota: TenantQuota;
  monthlyUsage: MonthlyUsageRollup;
  auditLogs: AuditLogEntry[];
  integrations: TenantIntegration[];
  cloudEvents: CloudEvent[];
  aiRouting: TenantAiRoutingSettings;
}

/**
 * Everything the console shows for one workspace, read through a repository as one member of it.
 * Null when that user has no overview of the tenant.
 */
export async function snapshotWorkspace(
  repository: FoundationRepository,
  tenantId: string,
  viewerUserId: string,
): Promise<WorkspaceSnapshot | null> {
  const overview = await repository.getTenantOverview(tenantId, viewerUserId);
  if (!overview) return null;
  const [members, preferences, auditLogs, integrations, cloudEvents, aiRouting] =
    await Promise.all([
      repository.listTenantMembers(tenantId),
      repository.getUserDeliveryPreferences(tenantId, viewerUserId),
      repository.listAuditLogs(tenantId, 20),
      repository.listIntegrations(tenantId),
      repository.listCloudEvents(tenantId, 20),
      repository.getAiRoutingSettings(tenantId),
    ]);
  return {
    tenant: overview.tenant,
    branding: overview.branding,
    assistant: overview.assistant,
    members,
    preferences,
    quota: overview.quota,
    monthlyUsage: overview.monthlyUsage,
    auditLogs,
    integrations,
    cloudEvents,
    aiRouting,
  };
}

/** The two demo workspaces, held in memory. Nothing here belongs to a real account. */
export async function loadSeededWorkspaces(): Promise<WorkspaceSnapshot[]> {
  const seeded = await createSeededMemoryRepository();

  const tenantConfigs = [
    { tenantId: seeded.tenants.independentTenantId, viewerUserId: seeded.users.mariaId },
    { tenantId: seeded.tenants.brokerageTenantId, viewerUserId: seeded.users.elenaId },
  ];

  const workspaces: WorkspaceSnapshot[] = [];
  for (const cfg of tenantConfigs) {
    const snapshot = await snapshotWorkspace(seeded.repository, cfg.tenantId, cfg.viewerUserId);
    if (snapshot) workspaces.push(snapshot);
  }
  return workspaces;
}
