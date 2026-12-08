import { z } from "zod";

export const AUDIT_ACTOR_TYPES = [
  "user",
  "assistant",
  "system",
  "webhook",
] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];
export const AuditActorTypeSchema = z.enum(AUDIT_ACTOR_TYPES);

export const APPROVAL_CHANNELS = [
  "ui",
  "voice_call",
  "automation",
  "system",
] as const;
export type ApprovalChannel = (typeof APPROVAL_CHANNELS)[number];
export const ApprovalChannelSchema = z.enum(APPROVAL_CHANNELS);

export const CreateAuditLogInputSchema = z.object({
  tenantId: z.string().uuid(),
  actorType: AuditActorTypeSchema,
  actorUserId: z.string().uuid().nullable().default(null),
  action: z.string().trim().min(1).max(120),
  resourceType: z.string().trim().min(1).max(80),
  resourceId: z.string().trim().min(1).max(160).nullable().default(null),
  approvalChannel: ApprovalChannelSchema.nullable().default(null),
  summary: z.string().trim().max(500).default(""),
  metadata: z.record(z.unknown()).default({}),
  ipAddress: z.string().max(80).nullable().default(null),
  userAgent: z.string().max(300).nullable().default(null),
  correlationId: z.string().max(120).nullable().default(null),
});
export type CreateAuditLogInput = z.infer<typeof CreateAuditLogInputSchema>;

export interface AuditLogEntry extends CreateAuditLogInput {
  id: number;
  createdAt: string;
}
