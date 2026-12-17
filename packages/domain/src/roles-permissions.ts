import { z } from "zod";

export const TENANT_ROLES = [
  "owner",
  "admin",
  "manager",
  "agent",
  "viewer",
] as const;

export type TenantRole = (typeof TENANT_ROLES)[number];
export const TenantRoleSchema = z.enum(TENANT_ROLES);

export const MEMBERSHIP_STATUSES = ["invited", "active", "suspended"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];
export const MembershipStatusSchema = z.enum(MEMBERSHIP_STATUSES);

export const PERMISSIONS = [
  "tenant:read",
  "tenant:manage",
  "members:read",
  "members:manage",
  "branding:manage",
  "assistant:manage",
  "billing:read",
  "billing:manage",
  "integrations:manage",
  "properties:read",
  "properties:write",
  "leads:read",
  "leads:write",
  "conversations:read",
  "conversations:reply_approve",
  "memory:read",
  "memory:manage",
  "calls:configure",
  "calls:execute_actions",
  "audit:read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export const PermissionSchema = z.enum(PERMISSIONS);

export const ROLE_RANK: Readonly<Record<TenantRole, number>> = {
  owner: 500,
  admin: 400,
  manager: 300,
  agent: 200,
  viewer: 100,
};

export const ROLE_DEFAULT_PERMISSIONS: Readonly<
  Record<TenantRole, readonly Permission[]>
> = {
  owner: [...PERMISSIONS],
  admin: PERMISSIONS.filter((permission) => permission !== "billing:manage"),
  manager: [
    "tenant:read",
    "members:read",
    "billing:read",
    "properties:read",
    "properties:write",
    "leads:read",
    "leads:write",
    "conversations:read",
    "conversations:reply_approve",
    "memory:read",
    "memory:manage",
    "calls:configure",
    "calls:execute_actions",
    "audit:read",
  ],
  agent: [
    "tenant:read",
    "members:read",
    "properties:read",
    "properties:write",
    "leads:read",
    "leads:write",
    "conversations:read",
    "conversations:reply_approve",
    "memory:read",
    "calls:configure",
    "calls:execute_actions",
  ],
  viewer: [
    "tenant:read",
    "members:read",
    "properties:read",
    "leads:read",
    "conversations:read",
    "memory:read",
    "calls:configure",
  ],
};

export function resolveEffectivePermissions(
  role: TenantRole,
  granted: readonly Permission[] = [],
  revoked: readonly Permission[] = [],
): Permission[] {
  const effective = new Set<Permission>(ROLE_DEFAULT_PERMISSIONS[role]);
  for (const permission of granted) {
    effective.add(permission);
  }
  for (const permission of revoked) {
    effective.delete(permission);
  }
  return PERMISSIONS.filter((permission) => effective.has(permission));
}

export function hasPermission(
  membership: {
    role: TenantRole;
    status: MembershipStatus;
    grantedPermissions?: readonly Permission[];
    revokedPermissions?: readonly Permission[];
  },
  required: Permission,
): boolean {
  if (membership.status !== "active") {
    return false;
  }
  const effective = resolveEffectivePermissions(
    membership.role,
    membership.grantedPermissions ?? [],
    membership.revokedPermissions ?? [],
  );
  return effective.includes(required);
}

export interface ManageMemberCheckInput {
  actorRole: TenantRole;
  targetCurrentRole?: TenantRole;
  targetNextRole?: TenantRole;
}

export interface ManageMemberCheckResult {
  allowed: boolean;
  reason?: string;
}

export function canActorManageMember(
  input: ManageMemberCheckInput,
): ManageMemberCheckResult {
  const { actorRole, targetCurrentRole, targetNextRole } = input;

  if (actorRole !== "owner" && actorRole !== "admin") {
    return {
      allowed: false,
      reason: "Only owners and admins can manage tenant members.",
    };
  }

  if (actorRole === "owner") {
    return { allowed: true };
  }

  if (targetCurrentRole === "owner") {
    return {
      allowed: false,
      reason: "Admins cannot modify or remove an owner.",
    };
  }

  if (targetNextRole === "owner") {
    return {
      allowed: false,
      reason: "Admins cannot assign the owner role.",
    };
  }

  return { allowed: true };
}

export interface PermissionDelegationCheckInput {
  actorUserId: string;
  targetUserId: string;
  actorMembership: {
    role: TenantRole;
    status: MembershipStatus;
    grantedPermissions?: readonly Permission[];
    revokedPermissions?: readonly Permission[];
  };
  grantedPermissions?: readonly Permission[];
  revokedPermissions?: readonly Permission[];
  /** The target's revoked list before the change, so lifting a revocation can be checked as a grant. */
  targetCurrentRevokedPermissions?: readonly Permission[];
}

export function validatePermissionDelegation(
  input: PermissionDelegationCheckInput,
): ManageMemberCheckResult {
  const {
    actorUserId,
    targetUserId,
    actorMembership,
    grantedPermissions,
    revokedPermissions,
  } = input;

  if (grantedPermissions === undefined && revokedPermissions === undefined) {
    return { allowed: true };
  }

  if (actorMembership.role === "owner") {
    return { allowed: true };
  }

  if (actorUserId === targetUserId) {
    return {
      allowed: false,
      reason: "Non-owners cannot modify their own permission overrides.",
    };
  }

  const allTouched = [
    ...(grantedPermissions ?? []),
    ...(revokedPermissions ?? []),
  ];

  if (allTouched.includes("billing:manage")) {
    return {
      allowed: false,
      reason: "Only owners can grant or revoke 'billing:manage'.",
    };
  }

  for (const perm of grantedPermissions ?? []) {
    if (!hasPermission(actorMembership, perm)) {
      return {
        allowed: false,
        reason: `Cannot grant permission '${perm}' that you do not hold.`,
      };
    }
  }

  // Lifting a revocation gives the permission back, so it follows the same rule as a grant.
  if (revokedPermissions !== undefined) {
    for (const perm of input.targetCurrentRevokedPermissions ?? []) {
      if (!revokedPermissions.includes(perm) && !hasPermission(actorMembership, perm)) {
        return {
          allowed: false,
          reason: `Cannot restore permission '${perm}' that you do not hold.`,
        };
      }
    }
  }

  return { allowed: true };
}
