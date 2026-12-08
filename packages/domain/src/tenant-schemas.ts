import { z } from "zod";
import {
  MembershipStatusSchema,
  PermissionSchema,
  TenantRoleSchema,
} from "./roles-permissions.js";

export const TENANT_TYPES = ["independent_agent", "brokerage"] as const;
export type TenantType = (typeof TENANT_TYPES)[number];
export const TenantTypeSchema = z.enum(TENANT_TYPES);

export const TENANT_STATUSES = ["active", "suspended", "archived"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];
export const TenantStatusSchema = z.enum(TENANT_STATUSES);

export const INVITATION_ROLES = ["admin", "manager", "agent", "viewer"] as const;
export type InvitationRole = (typeof INVITATION_ROLES)[number];
export const InvitationRoleSchema = z.enum(INVITATION_ROLES);

export const INVITATION_STATUSES = [
  "pending",
  "accepted",
  "revoked",
  "expired",
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];
export const InvitationStatusSchema = z.enum(INVITATION_STATUSES);

export const TenantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$/,
    "Slug must be 3-63 lowercase alphanumeric characters or hyphens.",
  );

export const CurrencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO 4217 code.");

export const ProfileSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string().max(120),
  avatarUrl: z.string().url().nullable(),
  preferredLocale: z.string().min(2).max(20),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const TenantSchema = z.object({
  id: z.string().uuid(),
  slug: TenantSlugSchema,
  name: z.string().trim().min(1).max(120),
  tenantType: TenantTypeSchema,
  status: TenantStatusSchema,
  defaultTimezone: z.string().min(1).max(80),
  defaultCurrency: CurrencyCodeSchema,
  createdBy: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Tenant = z.infer<typeof TenantSchema>;

export const CreateTenantInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: TenantSlugSchema,
  tenantType: TenantTypeSchema,
  defaultTimezone: z.string().trim().min(1).max(80).default("UTC"),
  defaultCurrency: CurrencyCodeSchema.default("USD"),
  productName: z.string().trim().min(1).max(80).optional(),
  assistantName: z.string().trim().min(1).max(60).optional(),
});
export type CreateTenantInput = z.infer<typeof CreateTenantInputSchema>;

export const TenantMembershipSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  userId: z.string().uuid(),
  role: TenantRoleSchema,
  status: MembershipStatusSchema,
  grantedPermissions: z.array(PermissionSchema),
  revokedPermissions: z.array(PermissionSchema),
  invitedBy: z.string().uuid().nullable(),
  joinedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type TenantMembership = z.infer<typeof TenantMembershipSchema>;

export const CreateInvitationInputSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  role: InvitationRoleSchema,
  expiresInHours: z.number().int().min(1).max(720).default(72),
});
export type CreateInvitationInput = z.infer<typeof CreateInvitationInputSchema>;

export const TenantInvitationSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  email: z.string().email(),
  role: InvitationRoleSchema,
  status: InvitationStatusSchema,
  invitedBy: z.string().uuid().nullable(),
  expiresAt: z.string().datetime(),
  acceptedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type TenantInvitation = z.infer<typeof TenantInvitationSchema>;

export const UpdateMemberInputSchema = z
  .object({
    role: TenantRoleSchema.optional(),
    status: MembershipStatusSchema.optional(),
    grantedPermissions: z.array(PermissionSchema).optional(),
    revokedPermissions: z.array(PermissionSchema).optional(),
  })
  .refine(
    (value) =>
      value.role !== undefined ||
      value.status !== undefined ||
      value.grantedPermissions !== undefined ||
      value.revokedPermissions !== undefined,
    { message: "At least one membership field must be provided." },
  );
export type UpdateMemberInput = z.infer<typeof UpdateMemberInputSchema>;
