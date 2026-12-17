import { createSeededMemoryRepository } from "@cecortex/db";
import { describe, expect, it, vi } from "vitest";
import { snapshotWorkspace } from "../src/lib/loadWorkspaces";

describe("workspace data sent to the browser", () => {
  it.each(["viewer", "admin"] as const)("only reads and returns console fields for a %s", async (role) => {
    const { repository, tenants, users } = await createSeededMemoryRepository();
    const tenantId = tenants.brokerageTenantId;
    const userId = users.sophiaId;
    await repository.updateMembership(tenantId, userId, {
      role,
      revokedPermissions: ["conversations:read", "audit:read"],
    });
    const preferences = await repository.upsertUserDeliveryPreferences(tenantId, userId, {
      quietHoursEnabled: true,
      quietHoursStart: "21:00",
      quietHoursEnd: "07:00",
      proactiveCallsEnabled: false,
    });
    const sensitiveReads = [
      vi.spyOn(repository, "listTenantMembers"),
      vi.spyOn(repository, "listCloudEvents"),
      vi.spyOn(repository, "listAuditLogs"),
      vi.spyOn(repository, "listIntegrations"),
      vi.spyOn(repository, "getAiRoutingSettings"),
    ];
    const preferencesRead = vi.spyOn(repository, "getUserDeliveryPreferences");
    const snapshot = await snapshotWorkspace(repository, tenantId, userId);

    for (const read of sensitiveReads) expect(read).not.toHaveBeenCalled();
    expect(preferencesRead).toHaveBeenCalledWith(tenantId, userId);
    expect(snapshot).toStrictEqual({
      tenant: { id: tenantId, slug: "harborstone-realty", name: "Harborstone International Realty" },
      branding: { primaryColor: "#132A3A", accentColor: "#0F766E" },
      assistant: { assistantName: "Harbor AI" },
      preferences: {
        proactiveCallsEnabled: false,
        quietHoursEnabled: true,
        quietHoursStart: "21:00",
        quietHoursEnd: "07:00",
        callMinUrgency: preferences.callMinUrgency,
      },
    });
  });

  it("skips preferences for non-members, suspended members and archived workspaces", async () => {
    const { repository, tenants, users } = await createSeededMemoryRepository();
    const tenantId = tenants.brokerageTenantId;
    const preferences = vi.spyOn(repository, "getUserDeliveryPreferences");
    expect(await snapshotWorkspace(repository, tenantId, users.mariaId)).toBeNull();
    await repository.updateMembership(tenantId, users.sophiaId, { status: "suspended" });
    expect(await snapshotWorkspace(repository, tenantId, users.sophiaId)).toBeNull();
    await repository.setTenantStatusForTest(tenantId, "archived");
    expect(await snapshotWorkspace(repository, tenantId, users.elenaId)).toBeNull();
    expect(preferences).not.toHaveBeenCalled();
  });
});
