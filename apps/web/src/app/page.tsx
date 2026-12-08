import { createSeededMemoryRepository } from "@cecortex/db";
import {
  WorkspaceFoundationConsole,
  type WorkspaceSnapshot,
} from "../components/WorkspaceFoundationConsole";

export default async function HomePage() {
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
    const [members, preferences, auditLogs] = await Promise.all([
      seeded.repository.listTenantMembers(cfg.tenantId),
      seeded.repository.getUserDeliveryPreferences(cfg.tenantId, cfg.viewerUserId),
      seeded.repository.listAuditLogs(cfg.tenantId, 20),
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
    });
  }

  return <WorkspaceFoundationConsole workspaces={workspaces} />;
}
