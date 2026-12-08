import { createSeededMemoryRepository, type TenantMemberWithProfile } from "@cecortex/db";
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

export async function loadSeededWorkspaces(): Promise<WorkspaceSnapshot[]> {
  const seeded = await createSeededMemoryRepository();

  const tenantConfigs = [
    {
      tenantId: seeded.tenants.independentTenantId,
      viewerUserId: seeded.users.mariaId,
    },
    {
      tenantId: seeded.tenants.brokerageTenantId,
      viewerUserId: seeded.users.elenaId,
    },
  ];

  const workspaces: WorkspaceSnapshot[] = [];
  for (const cfg of tenantConfigs) {
    const overview = await seeded.repository.getTenantOverview(
      cfg.tenantId,
      cfg.viewerUserId,
    );
    if (!overview) continue;
    const [members, preferences, auditLogs, integrations, cloudEvents, aiRouting] =
      await Promise.all([
        seeded.repository.listTenantMembers(cfg.tenantId),
        seeded.repository.getUserDeliveryPreferences(
          cfg.tenantId,
          cfg.viewerUserId,
        ),
        seeded.repository.listAuditLogs(cfg.tenantId, 20),
        seeded.repository.listIntegrations(cfg.tenantId),
        seeded.repository.listCloudEvents(cfg.tenantId, 20),
        seeded.repository.getAiRoutingSettings(cfg.tenantId),
      ]);
    workspaces.push({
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
    });
  }

  return workspaces;
}
