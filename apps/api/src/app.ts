import { Hono, type Context } from "hono";
import { ZodError, type ZodTypeAny, type z } from "zod";
import {
  canActorManageMember,
  CreateIntegrationInputSchema,
  CreateInvitationInputSchema,
  CreateTenantInputSchema,
  evaluateProactiveCallDecision,
  evaluateQuotaStatus,
  hasPermission,
  IntegrationProviderSchema,
  normalizeIncomingWebhook,
  ProactiveCallCandidateEventSchema,
  RecordUsageInputSchema,
  resolveEffectivePermissions,
  toUtcBillingMonth,
  UpdateAiRoutingSettingsInputSchema,
  UpdateAssistantSettingsInputSchema,
  UpdateBrandingInputSchema,
  UpdateDeliveryPreferencesInputSchema,
  UpdateMemberInputSchema,
  validatePermissionDelegation,
  type Permission,
  type TenantMembership,
} from "@cecortex/domain";
import { HybridModelRouter } from "@cecortex/ai";
import { RepositoryError, type FoundationRepository } from "@cecortex/db";
import {
  sha256Hex,
  timingSafeEqualSecret,
  type AuthenticatedActor,
  type AuthVerifier,
} from "./auth.js";
import {
  processCloudEventById,
  type EventQueueMessage,
} from "./event-processor.js";
import { verifyWebhookHmacSignature } from "./webhook-security.js";

export interface WebhookSecretsConfig {
  facebookAppSecret?: string;
  facebookVerifyToken?: string;
  customWebhookSecret?: string;
}

export interface ApiAppDependencies {
  repository: FoundationRepository;
  authVerifier: AuthVerifier;
  internalApiKey?: string;
  modelRouter?: HybridModelRouter;
  enqueueEvent?: (message: EventQueueMessage) => Promise<void>;
  webhookSecrets?: WebhookSecretsConfig;
}

interface AppVariables {
  correlationId: string;
  actor?: AuthenticatedActor;
}

class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 500,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const MAX_JSON_BODY_BYTES = 64 * 1024; // 64 KiB hard cap per API request

async function readBoundedBytes(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new HttpError(
        413,
        "PAYLOAD_TOO_LARGE",
        `Request body exceeds the ${maxBytes} byte limit.`,
      );
    }
  }

  const body = request.body;
  if (!body) {
    return new Uint8Array(0);
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel();
          throw new HttpError(
            413,
            "PAYLOAD_TOO_LARGE",
            `Request body exceeds the ${maxBytes} byte limit.`,
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function readBoundedText(
  request: Request,
  maxBytes: number,
): Promise<string> {
  const bytes = await readBoundedBytes(request, maxBytes);
  return new TextDecoder().decode(bytes);
}

async function parseJsonBody<S extends ZodTypeAny>(
  c: Context<{ Variables: AppVariables }>,
  schema: S,
): Promise<z.output<S>> {
  const text = await readBoundedText(c.req.raw, MAX_JSON_BODY_BYTES);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(
      422,
      "VALIDATION_ERROR",
      "Request validation failed.",
      parsed.error.flatten(),
    );
  }
  return parsed.data;
}

function mapRepositoryError(err: RepositoryError): HttpError {
  switch (err.code) {
    case "NOT_FOUND":
      return new HttpError(404, "NOT_FOUND", err.message);
    case "CONFLICT":
      return new HttpError(409, "CONFLICT", err.message);
    case "INVALID_STATE":
      return new HttpError(422, "INVALID_STATE", err.message);
    case "FORBIDDEN":
      return new HttpError(403, "FORBIDDEN", err.message);
    default:
      return new HttpError(500, "INTERNAL_ERROR", err.message);
  }
}

export function createApiApp(deps: ApiAppDependencies): Hono<{
  Variables: AppVariables;
}> {
  const app = new Hono<{ Variables: AppVariables }>();

  app.use("*", async (c, next) => {
    const correlationId = c.req.header("x-request-id") ?? crypto.randomUUID();
    c.set("correlationId", correlationId);
    c.header("x-request-id", correlationId);
    await next();
  });

  app.onError((err, c) => {
    const correlationId = c.get("correlationId") ?? crypto.randomUUID();
    let httpErr: HttpError;

    if (err instanceof HttpError) {
      httpErr = err;
    } else if (err instanceof RepositoryError) {
      httpErr = mapRepositoryError(err);
    } else if (err instanceof ZodError) {
      httpErr = new HttpError(
        422,
        "VALIDATION_ERROR",
        "Validation failed.",
        err.flatten(),
      );
    } else {
      console.error(
        JSON.stringify({
          level: "error",
          correlationId,
          message: err instanceof Error ? err.message : "Unhandled error",
        }),
      );
      httpErr = new HttpError(
        500,
        "INTERNAL_ERROR",
        "An unexpected internal error occurred.",
      );
    }

    return c.json(
      {
        error: {
          code: httpErr.code,
          message: httpErr.message,
          correlationId,
          ...(httpErr.details !== undefined ? { details: httpErr.details } : {}),
        },
      },
      httpErr.status,
    );
  });

  async function requireActor(
    c: Context<{ Variables: AppVariables }>,
  ): Promise<AuthenticatedActor> {
    const authHeader = c.req.header("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new HttpError(
        401,
        "UNAUTHORIZED",
        "Missing or invalid Bearer authorization header.",
      );
    }
    const token = authHeader.slice("Bearer ".length).trim();
    const actor = await deps.authVerifier.verifyBearerToken(token);
    if (!actor) {
      throw new HttpError(401, "UNAUTHORIZED", "Invalid or expired access token.");
    }
    c.set("actor", actor);
    return actor;
  }

  async function requireTenantMembership(
    tenantId: string,
    userId: string,
    requiredPermission?: Permission,
  ): Promise<TenantMembership> {
    const [tenant, membership] = await Promise.all([
      deps.repository.getTenantById(tenantId),
      deps.repository.getMembership(tenantId, userId),
    ]);
    if (!membership || membership.status !== "active") {
      throw new HttpError(
        403,
        "FORBIDDEN",
        "You do not have active access to this tenant workspace.",
      );
    }
    if (!tenant || tenant.status !== "active") {
      throw new HttpError(
        403,
        "TENANT_INACTIVE",
        "This tenant workspace is suspended or archived.",
      );
    }
    if (requiredPermission && !hasPermission(membership, requiredPermission)) {
      throw new HttpError(
        403,
        "INSUFFICIENT_PERMISSIONS",
        `Missing required permission '${requiredPermission}'.`,
      );
    }
    return membership;
  }

  // Health
  app.get("/health", (c) => {
    return c.json({
      status: "ok",
      service: "cecortex-api",
      phase: "phase-2-events-and-hybrid-ai",
      timestamp: new Date().toISOString(),
      correlationId: c.get("correlationId"),
    });
  });

  // Meta Facebook/Instagram Webhook Verification Challenge (GET)
  app.get("/webhooks/facebook", async (c) => {
    const mode = c.req.query("hub.mode");
    const verifyToken = c.req.query("hub.verify_token") ?? "";
    const challenge = c.req.query("hub.challenge") ?? "";
    const expectedToken = deps.webhookSecrets?.facebookVerifyToken ?? "";

    if (
      mode !== "subscribe" ||
      !expectedToken ||
      !(await timingSafeEqualSecret(verifyToken, expectedToken))
    ) {
      throw new HttpError(
        403,
        "WEBHOOK_VERIFY_FAILED",
        "Webhook verification token mismatch.",
      );
    }

    if (!/^[A-Za-z0-9._-]{1,128}$/.test(challenge)) {
      throw new HttpError(
        400,
        "INVALID_CHALLENGE",
        "Invalid webhook verification challenge format.",
      );
    }

    return new Response(challenge, {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    });
  });

  // Webhook Ingestion Gateway (HMAC-SHA256 verified, persist-before-ack, deduplicated)
  // Supports unified Meta callback URL `POST /webhooks/facebook` (selecting
  // facebook_page vs instagram_professional from the verified envelope `object`)
  // as well as explicit `/webhooks/:provider`.
  app.post("/webhooks/:provider", async (c) => {
    const providerParam = c.req.param("provider");
    const isMetaUnified = providerParam === "facebook" || providerParam === "meta";
    let explicitProvider:
      | "facebook_page"
      | "instagram_professional"
      | "custom_webhook"
      | null = null;
    if (!isMetaUnified) {
      const parsed = IntegrationProviderSchema.safeParse(providerParam);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "UNSUPPORTED_PROVIDER",
          "Unsupported webhook provider.",
        );
      }
      explicitProvider = parsed.data;
    }

    const rawBytes = await readBoundedBytes(c.req.raw, MAX_JSON_BODY_BYTES);
    const isCustom = explicitProvider === "custom_webhook";
    const sigHeader = isCustom
      ? c.req.header("x-cecortex-signature-256")
      : c.req.header("x-hub-signature-256");
    const secret = isCustom
      ? deps.webhookSecrets?.customWebhookSecret
      : deps.webhookSecrets?.facebookAppSecret;

    const validSignature = await verifyWebhookHmacSignature(
      rawBytes,
      sigHeader,
      secret,
    );
    if (!validSignature) {
      throw new HttpError(
        401,
        "INVALID_WEBHOOK_SIGNATURE",
        "Missing or invalid webhook HMAC-SHA256 signature.",
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(new TextDecoder().decode(rawBytes));
    } catch {
      throw new HttpError(400, "INVALID_JSON", "Webhook body must be valid JSON.");
    }

    const rawObj =
      typeof rawJson === "object" && rawJson !== null
        ? (rawJson as Record<string, unknown>)
        : {};
    const provider:
      | "facebook_page"
      | "instagram_professional"
      | "custom_webhook" =
      explicitProvider ??
      (rawObj.object === "instagram"
        ? "instagram_professional"
        : "facebook_page");

    const normalizedList = normalizeIncomingWebhook(provider, rawJson);
    const correlationId = c.get("correlationId");
    const results: Array<{
      eventId: string;
      tenantId: string;
      deduplicated: boolean;
      status: string;
    }> = [];

    for (const normalized of normalizedList) {
      const integration =
        await deps.repository.findActiveIntegrationByExternalAccount(
          provider,
          normalized.externalAccountId,
        );
      if (!integration) {
        continue;
      }

      const tenant = await deps.repository.getTenantById(integration.tenantId);
      if (!tenant || tenant.status !== "active") {
        continue;
      }

      // Persist before ack & deduplicate on (tenant_id, provider, external_event_id)
      const { event, deduplicated } = await deps.repository.ingestCloudEvent({
        tenantId: integration.tenantId,
        integrationId: integration.id,
        source: "webhook",
        provider,
        externalEventId: normalized.externalEventId,
        eventType: normalized.eventType,
        signatureVerified: true,
        occurredAt: normalized.occurredAt,
        payload: normalized.rawSnippet,
        normalized,
        correlationId,
      });

      await deps.repository.updateIntegrationHealth(integration.id, {
        lastWebhookAt: new Date().toISOString(),
      });

      if (!deduplicated) {
        if (deps.enqueueEvent) {
          // Enqueue BEFORE transitioning status to 'queued'; if enqueue throws,
          // the row stays 'pending' so the scheduled sweep recovers it automatically.
          await deps.enqueueEvent({
            eventId: event.id,
            tenantId: integration.tenantId,
            correlationId,
          });
          await deps.repository.updateCloudEventProcessing(
            integration.tenantId,
            event.id,
            { status: "queued" },
          );
        }
      }

      results.push({
        eventId: event.id,
        tenantId: integration.tenantId,
        deduplicated,
        status: deduplicated ? event.status : "queued",
      });
    }

    return c.json(
      {
        received: true,
        acceptedCount: results.length,
        events: results,
      },
      200,
    );
  });

  // Tenants
  app.post("/v1/tenants", async (c) => {
    const actor = await requireActor(c);
    const input = await parseJsonBody(c, CreateTenantInputSchema);

    await deps.repository.ensureProfile({
      id: actor.userId,
      email: actor.email,
      fullName: actor.fullName,
    });

    const overview = await deps.repository.createTenantWorkspace(
      actor.userId,
      input,
    );

    await deps.repository.appendAuditLog({
      tenantId: overview.tenant.id,
      actorType: "user",
      actorUserId: actor.userId,
      action: "tenant.created",
      resourceType: "tenant",
      resourceId: overview.tenant.id,
      approvalChannel: "ui",
      summary: `Created ${overview.tenant.tenantType} workspace '${overview.tenant.name}'`,
      metadata: { slug: overview.tenant.slug, tenantType: overview.tenant.tenantType },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    return c.json(
      {
        ...overview,
        effectivePermissions: resolveEffectivePermissions(
          overview.membership.role,
          overview.membership.grantedPermissions,
          overview.membership.revokedPermissions,
        ),
      },
      201,
    );
  });

  app.get("/v1/tenants", async (c) => {
    const actor = await requireActor(c);
    const items = await deps.repository.listUserTenants(actor.userId);
    return c.json({ items });
  });

  app.get("/v1/tenants/:tenantId", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    const membership = await requireTenantMembership(
      tenantId,
      actor.userId,
      "tenant:read",
    );
    const overview = await deps.repository.getTenantOverview(
      tenantId,
      actor.userId,
    );
    if (!overview) {
      throw new HttpError(404, "NOT_FOUND", "Tenant workspace not found.");
    }
    const canReadBilling = hasPermission(membership, "billing:read");
    return c.json({
      tenant: overview.tenant,
      membership: overview.membership,
      branding: overview.branding,
      assistant: overview.assistant,
      quota: canReadBilling ? overview.quota : null,
      monthlyUsage: canReadBilling ? overview.monthlyUsage : null,
      effectivePermissions: resolveEffectivePermissions(
        membership.role,
        membership.grantedPermissions,
        membership.revokedPermissions,
      ),
      quotaStatus: canReadBilling
        ? evaluateQuotaStatus(overview.quota, overview.monthlyUsage)
        : null,
    });
  });

  // Members & Invitations
  app.get("/v1/tenants/:tenantId/members", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "members:read");
    const members = await deps.repository.listTenantMembers(tenantId);
    return c.json({ items: members });
  });

  app.post("/v1/tenants/:tenantId/invitations", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    const actorMembership = await requireTenantMembership(
      tenantId,
      actor.userId,
      "members:manage",
    );
    const input = await parseJsonBody(c, CreateInvitationInputSchema);

    const roleCheck = canActorManageMember({
      actorRole: actorMembership.role,
      targetNextRole: input.role,
    });
    if (!roleCheck.allowed) {
      throw new HttpError(403, "FORBIDDEN", roleCheck.reason ?? "Forbidden.");
    }

    const rawToken = crypto.randomUUID() + crypto.randomUUID();
    const tokenHash = await sha256Hex(rawToken);
    const invitation = await deps.repository.createInvitation(
      tenantId,
      actor.userId,
      input,
      tokenHash,
    );

    await deps.repository.appendAuditLog({
      tenantId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "member.invited",
      resourceType: "tenant_invitation",
      resourceId: invitation.id,
      approvalChannel: "ui",
      summary: `Invited ${invitation.email} as ${invitation.role}`,
      metadata: { email: invitation.email, role: invitation.role },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    return c.json({ invitation }, 201);
  });

  app.patch("/v1/tenants/:tenantId/members/:userId", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    const targetUserId = c.req.param("userId");

    const actorMembership = await requireTenantMembership(
      tenantId,
      actor.userId,
      "members:manage",
    );
    const targetMembership = await deps.repository.getMembership(
      tenantId,
      targetUserId,
    );
    if (!targetMembership) {
      throw new HttpError(404, "NOT_FOUND", "Target member not found.");
    }

    const input = await parseJsonBody(c, UpdateMemberInputSchema);
    const roleCheck = canActorManageMember({
      actorRole: actorMembership.role,
      targetCurrentRole: targetMembership.role,
      targetNextRole: input.role ?? targetMembership.role,
    });
    if (!roleCheck.allowed) {
      throw new HttpError(403, "FORBIDDEN", roleCheck.reason ?? "Forbidden.");
    }

    const delegationCheck = validatePermissionDelegation({
      actorUserId: actor.userId,
      targetUserId,
      actorMembership,
      grantedPermissions: input.grantedPermissions,
      revokedPermissions: input.revokedPermissions,
    });
    if (!delegationCheck.allowed) {
      throw new HttpError(
        403,
        "FORBIDDEN",
        delegationCheck.reason ?? "Forbidden permission delegation.",
      );
    }

    const updated = await deps.repository.updateMembership(
      tenantId,
      targetUserId,
      input,
    );

    await deps.repository.appendAuditLog({
      tenantId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "member.updated",
      resourceType: "tenant_membership",
      resourceId: updated.id,
      approvalChannel: "ui",
      summary: `Updated member ${targetUserId} to role '${updated.role}' (${updated.status})`,
      metadata: {
        previousRole: targetMembership.role,
        nextRole: updated.role,
        nextStatus: updated.status,
      },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    return c.json({ membership: updated });
  });

  // Branding & Assistant Identity
  app.patch("/v1/tenants/:tenantId/branding", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "branding:manage");
    const input = await parseJsonBody(c, UpdateBrandingInputSchema);
    const branding = await deps.repository.updateBranding(
      tenantId,
      actor.userId,
      input,
    );

    await deps.repository.appendAuditLog({
      tenantId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "branding.updated",
      resourceType: "tenant_branding",
      resourceId: tenantId,
      approvalChannel: "ui",
      summary: `Updated branding (${branding.productName})`,
      metadata: { ...input },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    return c.json({ branding });
  });

  app.patch("/v1/tenants/:tenantId/assistant", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "assistant:manage");
    const input = await parseJsonBody(c, UpdateAssistantSettingsInputSchema);
    const assistant = await deps.repository.updateAssistantSettings(
      tenantId,
      actor.userId,
      input,
    );

    await deps.repository.appendAuditLog({
      tenantId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "assistant.updated",
      resourceType: "tenant_assistant_settings",
      resourceId: tenantId,
      approvalChannel: "ui",
      summary: `Updated assistant identity (${assistant.assistantName}, voice: ${assistant.voiceProvider})`,
      metadata: { ...input },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    return c.json({ assistant });
  });

  // User Delivery & Proactive Voice Calling Preferences
  app.get("/v1/tenants/:tenantId/preferences/me", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "calls:configure");
    const preferences = await deps.repository.getUserDeliveryPreferences(
      tenantId,
      actor.userId,
    );
    return c.json({ preferences });
  });

  app.put("/v1/tenants/:tenantId/preferences/me", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "calls:configure");
    const input = await parseJsonBody(c, UpdateDeliveryPreferencesInputSchema);
    const preferences = await deps.repository.upsertUserDeliveryPreferences(
      tenantId,
      actor.userId,
      input,
    );

    await deps.repository.appendAuditLog({
      tenantId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "preferences.proactive_calls_updated",
      resourceType: "user_delivery_preferences",
      resourceId: preferences.id,
      approvalChannel: "ui",
      summary: `Updated delivery and proactive voice calling settings (enabled: ${String(preferences.proactiveCallsEnabled)}, threshold: ${preferences.callMinUrgency})`,
      metadata: {
        proactiveCallsEnabled: preferences.proactiveCallsEnabled,
        callMinUrgency: preferences.callMinUrgency,
        quietHoursEnabled: preferences.quietHoursEnabled,
      },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    return c.json({ preferences });
  });

  // Deterministic Proactive Voice Call Decision Preview
  app.post("/v1/tenants/:tenantId/calls/evaluate", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "calls:configure");
    const candidate = await parseJsonBody(c, ProactiveCallCandidateEventSchema);
    const preferences = await deps.repository.getUserDeliveryPreferences(
      tenantId,
      actor.userId,
    );
    const decision = evaluateProactiveCallDecision(candidate, preferences);
    return c.json({ decision, preferences });
  });

  // Usage Accounting & Quotas
  app.get("/v1/tenants/:tenantId/usage", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "billing:read");

    const billingMonth = c.req.query("month") ?? toUtcBillingMonth();
    const [quota, rollup] = await Promise.all([
      deps.repository.getTenantQuota(tenantId),
      deps.repository.getMonthlyUsageRollup(tenantId, billingMonth),
    ]);
    if (!quota) {
      throw new HttpError(404, "NOT_FOUND", "Tenant quota not found.");
    }

    return c.json({
      quota,
      rollup,
      evaluation: evaluateQuotaStatus(quota, rollup),
    });
  });

  app.post("/v1/tenants/:tenantId/usage", async (c) => {
    const tenantId = c.req.param("tenantId");
    const internalHeader = c.req.header("x-cecortex-internal-key") ?? "";
    const isInternalService =
      Boolean(deps.internalApiKey) &&
      (await timingSafeEqualSecret(internalHeader, deps.internalApiKey ?? ""));

    let actorUserId: string | null = null;
    if (!isInternalService) {
      const actor = await requireActor(c);
      await requireTenantMembership(tenantId, actor.userId, "billing:manage");
      actorUserId = actor.userId;
    }

    const input = await parseJsonBody(c, RecordUsageInputSchema);
    const result = await deps.repository.recordUsage(tenantId, actorUserId, {
      ...input,
      correlationId: input.correlationId ?? c.get("correlationId"),
    });

    const quota = await deps.repository.getTenantQuota(tenantId);
    const rollup = await deps.repository.getMonthlyUsageRollup(
      tenantId,
      result.entry.billingMonth,
    );

    return c.json(
      {
        entry: result.entry,
        deduplicated: result.deduplicated,
        evaluation: quota ? evaluateQuotaStatus(quota, rollup) : null,
      },
      result.deduplicated ? 200 : 201,
    );
  });

  // Audit Logs
  app.get("/v1/tenants/:tenantId/audit-logs", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "audit:read");
    const rawLimit = Number(c.req.query("limit") ?? "50");
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200)
      : 50;
    const items = await deps.repository.listAuditLogs(tenantId, limit);
    return c.json({ items });
  });

  // Phase 2: Integrations & Health
  app.get("/v1/tenants/:tenantId/integrations", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "tenant:read");
    const items = await deps.repository.listIntegrations(tenantId);
    return c.json({ items });
  });

  app.post("/v1/tenants/:tenantId/integrations", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "integrations:manage");
    const input = await parseJsonBody(c, CreateIntegrationInputSchema);
    const integration = await deps.repository.createIntegration(
      tenantId,
      actor.userId,
      input,
    );

    await deps.repository.appendAuditLog({
      tenantId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "integration.connected",
      resourceType: "tenant_integration",
      resourceId: integration.id,
      approvalChannel: "ui",
      summary: `Connected ${integration.provider} account '${integration.displayName}'`,
      metadata: {
        provider: integration.provider,
        externalAccountId: integration.externalAccountId,
      },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    return c.json({ integration }, 201);
  });

  // Phase 2: Cloud Events & Dead-Letter Replay
  app.get("/v1/tenants/:tenantId/events", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "conversations:read");
    const rawLimit = Number(c.req.query("limit") ?? "50");
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100)
      : 50;
    const items = await deps.repository.listCloudEvents(tenantId, limit);
    return c.json({ items });
  });

  app.get("/v1/tenants/:tenantId/events/:eventId", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    const eventId = c.req.param("eventId");
    await requireTenantMembership(tenantId, actor.userId, "conversations:read");
    const event = await deps.repository.getCloudEvent(tenantId, eventId);
    if (!event) {
      throw new HttpError(404, "NOT_FOUND", "Cloud event not found.");
    }
    const attempts = await deps.repository.listEventProcessingAttempts(
      tenantId,
      eventId,
    );
    return c.json({ event, attempts });
  });

  app.post("/v1/tenants/:tenantId/events/:eventId/replay", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    const eventId = c.req.param("eventId");
    await requireTenantMembership(tenantId, actor.userId, "integrations:manage");

    const event = await deps.repository.getCloudEvent(tenantId, eventId);
    if (!event) {
      throw new HttpError(404, "NOT_FOUND", "Cloud event not found.");
    }
    if (event.status !== "failed" && event.status !== "dead_letter") {
      throw new HttpError(
        409,
        "EVENT_NOT_REPLAYABLE",
        `Only 'failed' or 'dead_letter' events can be replayed (current status: '${event.status}').`,
      );
    }

    await deps.repository.updateCloudEventProcessing(tenantId, eventId, {
      status: "queued",
      attemptCount: 0,
      nextRetryAt: null,
      lastError: null,
    });

    if (deps.enqueueEvent) {
      await deps.enqueueEvent({
        eventId,
        tenantId,
        correlationId: c.get("correlationId"),
      });
    } else if (deps.modelRouter) {
      await processCloudEventById({
        eventId,
        tenantId,
        attemptNumber: 1,
        repository: deps.repository,
        modelRouter: deps.modelRouter,
      });
    }

    await deps.repository.appendAuditLog({
      tenantId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "event.replayed",
      resourceType: "cloud_event",
      resourceId: eventId,
      approvalChannel: "ui",
      summary: `Replayed ${event.status} cloud event (${event.eventType})`,
      metadata: { previousStatus: event.status },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    const refreshed = await deps.repository.getCloudEvent(tenantId, eventId);
    return c.json({ replayed: true, event: refreshed });
  });

  // Phase 2: Hybrid AI Model Routing (Cloudflare Workers AI + OpenAI)
  app.get("/v1/tenants/:tenantId/ai-routing", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "tenant:read");
    const routing = await deps.repository.getAiRoutingSettings(tenantId);
    return c.json({ routing });
  });

  app.patch("/v1/tenants/:tenantId/ai-routing", async (c) => {
    const actor = await requireActor(c);
    const tenantId = c.req.param("tenantId");
    await requireTenantMembership(tenantId, actor.userId, "assistant:manage");
    const input = await parseJsonBody(c, UpdateAiRoutingSettingsInputSchema);
    const routing = await deps.repository.updateAiRoutingSettings(
      tenantId,
      actor.userId,
      input,
    );

    await deps.repository.appendAuditLog({
      tenantId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "ai_routing.updated",
      resourceType: "tenant_ai_routing_settings",
      resourceId: tenantId,
      approvalChannel: "ui",
      summary: `Updated AI routing (triage: ${routing.triageProvider}/${routing.triageModel}, main: ${routing.mainProvider}/${routing.mainModel})`,
      metadata: { ...input },
      ipAddress: c.req.header("cf-connecting-ip") ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      correlationId: c.get("correlationId"),
    });

    return c.json({ routing });
  });

  return app;
}
