import { SupabaseFoundationRepository } from "@cecortex/db";
import {
  CreateTenantInputSchema,
  isTenantSlug,
  resolveEffectivePermissions,
  slugFromBusinessName,
  TenantRoleSchema,
  type TenantType,
} from "@cecortex/domain";
import { snapshotWorkspace, type WorkspaceSnapshot } from "./loadWorkspaces";
import type { SessionUser } from "./session";
import { createAdminClient } from "./supabase/server";
import { saveWorkspaceSettings } from "./workspaceSettings";

/**
 * Workspaces of a signed-in user.
 *
 * These functions use the service role, which is not limited by row-level security, so the
 * rule here is fixed: every read starts from the user's own active memberships, and a tenant
 * is never looked up by a value the browser sent without that membership being matched first.
 */

export class WorkspaceSetupError extends Error {}

function requireRepository(): SupabaseFoundationRepository {
  const client = createAdminClient();
  if (!client) {
    throw new WorkspaceSetupError("SUPABASE_SERVICE_ROLE_KEY is not set on this server.");
  }
  return new SupabaseFoundationRepository(client);
}

/** Every workspace the user is an active member of, in the shape the console renders. */
export async function loadUserWorkspaces(user: SessionUser): Promise<WorkspaceSnapshot[]> {
  const repository = requireRepository();
  await repository.ensureProfile({ id: user.userId, email: user.email, fullName: user.fullName });

  const memberships = await repository.listUserTenants(user.userId);
  const snapshots = await Promise.all(
    memberships
      .filter((item) => item.tenant.status === "active")
      .map((item) => snapshotWorkspace(repository, item.tenant.id, user.userId)),
  );
  return snapshots.filter((item): item is WorkspaceSnapshot => item !== null);
}

export interface MemberWorkspace {
  tenantId: string;
  slug: string;
  name: string;
  assistantName: string;
  /** The user's role in it: owner, admin, manager, agent or viewer. */
  role: string;
  memoryAccess: "none" | "read" | "manage";
}

/**
 * The workspace a signed-in user named, by id or slug, when they are an active member of it.
 * Null otherwise, including when the workspace exists but belongs to someone else.
 */
export async function findMemberWorkspace(userId: string, requested: unknown): Promise<MemberWorkspace | null> {
  if (!isTenantSlug(requested)) return null;
  const client = createAdminClient();
  if (!client) return null;

  const { data, error } = await client
    .from("tenant_memberships")
    .select("role, granted_permissions, revoked_permissions, tenants(id, slug, name, status, tenant_assistant_settings(assistant_name))")
    .eq("user_id", userId)
    .eq("status", "active");
  if (error) throw new Error("Could not read workspace memberships.");

  for (const row of data ?? []) {
    const tenant = (Array.isArray(row.tenants) ? row.tenants[0] : row.tenants) as
      | {
          id: string;
          slug: string;
          name: string;
          status: string;
          tenant_assistant_settings:
            | { assistant_name: string }
            | Array<{ assistant_name: string }>
            | null;
        }
      | null
      | undefined;
    if (!tenant || tenant.status !== "active") continue;
    if (tenant.id !== requested && tenant.slug !== requested) continue;
    const role = TenantRoleSchema.safeParse(row.role);
    if (!role.success) return null;
    const permissions = resolveEffectivePermissions(role.data, row.granted_permissions ?? [], row.revoked_permissions ?? []);
    const settings = Array.isArray(tenant.tenant_assistant_settings)
      ? tenant.tenant_assistant_settings[0]
      : tenant.tenant_assistant_settings;
    return {
      tenantId: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      assistantName: settings?.assistant_name?.trim() || "Cece",
      role: role.data,
      memoryAccess: !permissions.includes("memory:read") ? "none" : permissions.includes("memory:manage") ? "manage" : "read",
    };
  }
  return null;
}

export async function createUserWorkspace(
  user: SessionUser,
  input: {
    name: string;
    assistantName: string;
    tenantType: TenantType;
    timezone: string;
    /** What the business does, and what it will use Cece for; both optional. */
    businessProfile?: string;
    assistantPurpose?: string;
  },
): Promise<string> {
  const repository = requireRepository();
  await repository.ensureProfile({ id: user.userId, email: user.email, fullName: user.fullName });

  const parsed = CreateTenantInputSchema.safeParse({
    name: input.name,
    slug: slugFromBusinessName(input.name, crypto.randomUUID().slice(0, 6)),
    tenantType: input.tenantType,
    defaultTimezone: input.timezone || "UTC",
    productName: input.name.slice(0, 80),
    assistantName: input.assistantName || "Cece",
  });
  if (!parsed.success) {
    throw new WorkspaceSetupError("Enter a business name of up to 120 characters and an assistant name of up to 60.");
  }
  // The database checks membership under a profile lock and grants starter credits once.
  const tenantId = await repository.createFirstWorkspace(user.userId, parsed.data);
  if (!tenantId) throw new WorkspaceSetupError("Your account already has a workspace.");
  const businessProfile = input.businessProfile?.trim() ?? "";
  const assistantPurpose = input.assistantPurpose?.trim() ?? "";
  if (businessProfile || assistantPurpose) {
    await saveWorkspaceSettings(tenantId, user.userId, { businessProfile, assistantPurpose });
  }
  return tenantId;
}
