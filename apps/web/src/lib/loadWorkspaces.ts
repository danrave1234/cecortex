import type { FoundationRepository } from "@cecortex/db";
import type {
  Tenant,
  TenantAssistantSettings,
  TenantBranding,
  UserDeliveryPreferences,
} from "@cecortex/domain";

/** This entire object is serialized to the browser for every role, including viewers. */
export interface WorkspaceSnapshot {
  tenant: Pick<Tenant, "id" | "slug" | "name">;
  branding: Pick<TenantBranding, "primaryColor" | "accentColor">;
  assistant: Pick<TenantAssistantSettings, "assistantName">;
  preferences: Pick<
    UserDeliveryPreferences,
    "proactiveCallsEnabled" | "quietHoursEnabled" | "quietHoursStart" | "quietHoursEnd" | "callMinUrgency"
  >;
}

/** The service role bypasses RLS. Only copy the fields the console needs, including in nested objects. */
export async function snapshotWorkspace(
  repository: Pick<FoundationRepository, "getTenantOverview" | "getUserDeliveryPreferences">,
  tenantId: string,
  viewerUserId: string,
): Promise<WorkspaceSnapshot | null> {
  const overview = await repository.getTenantOverview(tenantId, viewerUserId);
  if (!overview || overview.tenant.status !== "active") return null;
  const { tenant, branding, assistant } = overview;
  const preferences = await repository.getUserDeliveryPreferences(tenantId, viewerUserId);
  return {
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
    branding: { primaryColor: branding.primaryColor, accentColor: branding.accentColor },
    assistant: { assistantName: assistant.assistantName },
    preferences: {
      proactiveCallsEnabled: preferences.proactiveCallsEnabled,
      quietHoursEnabled: preferences.quietHoursEnabled,
      quietHoursStart: preferences.quietHoursStart,
      quietHoursEnd: preferences.quietHoursEnd,
      callMinUrgency: preferences.callMinUrgency,
    },
  };
}
