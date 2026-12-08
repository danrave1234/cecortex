import {
  clampText,
  createRateLimiter,
  isCrossSiteRequest,
  isLoopbackHost,
  isTenantSlug,
  safeBrowserTarget,
  TURN_LIMITS,
  type RateLimiter,
} from "@cecortex/domain";
import { NextResponse } from "next/server";
import type { CeceAppContextPayload, CeceClientAction } from "./ceceActions";
import { loadSeededWorkspaces } from "./loadWorkspaces";

/**
 * The one place every assistant route decides who may call it and for which workspace.
 *
 * The web app has no sign-in yet, so these routes are a demo surface: they answer on the
 * developer's own machine, and on a deployed server only when CECE_PUBLIC_DEMO=true is set
 * on purpose. When sign-in is added, `authorizeCeceRequest` and `resolveWorkspace` are where
 * the session and the membership check go; no route reads a tenant from anywhere else.
 */

export type CeceRouteKind = "chat" | "speech" | "listen" | "memory" | "config";

const MINUTE_MS = 60_000;

/** Requests per minute per caller, and the largest body accepted, for each kind of route. */
const ROUTE_LIMITS: Record<CeceRouteKind, { perMinute: number; maxBodyBytes: number }> = {
  chat: { perMinute: 30, maxBodyBytes: 64_000 },
  speech: { perMinute: 60, maxBodyBytes: 8_000 },
  // The wake watcher sends a short clip each time it hears a voice, so listening needs more room.
  listen: { perMinute: 120, maxBodyBytes: 6_000_000 },
  memory: { perMinute: 60, maxBodyBytes: 8_000 },
  config: { perMinute: 30, maxBodyBytes: 8_000 },
};

const limiters = new Map<CeceRouteKind, RateLimiter>();

function limiterFor(kind: CeceRouteKind): RateLimiter {
  let limiter = limiters.get(kind);
  if (!limiter) {
    limiter = createRateLimiter({ limit: ROUTE_LIMITS[kind].perMinute, windowMs: MINUTE_MS });
    limiters.set(kind, limiter);
  }
  return limiter;
}

export type CeceAccess = { ok: true } | { ok: false; response: NextResponse };

function deny(status: number, error: string, headers?: Record<string, string>): CeceAccess {
  return { ok: false, response: NextResponse.json({ error }, { status, headers }) };
}

/** True on the developer's own machine. A production build never counts, whatever its Host header says. */
export function isLocalDevelopment(request: Request): boolean {
  return process.env.NODE_ENV !== "production" && isLoopbackHost(request.headers.get("host"));
}

function callerKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return clampText(forwarded, 64) || "direct";
}

export function authorizeCeceRequest(request: Request, kind: CeceRouteKind): CeceAccess {
  if (
    isCrossSiteRequest({
      host: request.headers.get("host"),
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
    })
  ) {
    return deny(403, "Requests from other sites are not accepted.");
  }

  if (!isLocalDevelopment(request) && process.env.CECE_PUBLIC_DEMO !== "true") {
    return deny(401, "Sign-in is required. Set CECE_PUBLIC_DEMO=true to open the demo assistant on this server.");
  }

  const declaredBytes = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredBytes) && declaredBytes > ROUTE_LIMITS[kind].maxBodyBytes) {
    return deny(413, "Request is too large.");
  }

  const decision = limiterFor(kind).take(callerKey(request), Date.now());
  if (!decision.allowed) {
    return deny(429, "Too many requests. Try again shortly.", {
      "Retry-After": String(Math.ceil(decision.retryAfterMs / 1000)),
    });
  }
  return { ok: true };
}

/** What the server itself knows about a workspace. The assistant's identity is taken from here, not from the caller. */
export interface CeceWorkspaceIdentity {
  tenantId: string;
  workspaceName: string;
  assistantName: string;
}

let workspaceIndex: Promise<Map<string, CeceWorkspaceIdentity>> | null = null;

function knownWorkspaces(): Promise<Map<string, CeceWorkspaceIdentity>> {
  workspaceIndex ??= loadSeededWorkspaces()
    .then(
      (list) =>
        new Map(
          list.map((w) => [
            w.tenant.slug,
            {
              tenantId: w.tenant.slug,
              workspaceName: w.tenant.name,
              assistantName: w.assistant.assistantName,
            },
          ]),
        ),
    )
    .catch((error: unknown) => {
      // A failed load is not remembered, so the next request tries again.
      workspaceIndex = null;
      throw error;
    });
  return workspaceIndex;
}

/**
 * The workspace a request names, or null when it is not one this server holds. Memory is
 * only ever read or written under the `tenantId` returned here.
 */
export async function resolveWorkspace(requested: unknown): Promise<CeceWorkspaceIdentity | null> {
  if (!isTenantSlug(requested)) return null;
  return (await knownWorkspaces()).get(requested) ?? null;
}

export function unknownWorkspaceResponse(): NextResponse {
  return NextResponse.json({ error: "Unknown workspace." }, { status: 403 });
}

/**
 * Rebuilds the app context from a request into a known shape. Every string is cut to a
 * length, the list of inquiries is capped, and the workspace and assistant names come from
 * the server's own record so a caller cannot rename the assistant or the business it serves.
 */
export function buildChatContext(raw: unknown, workspace: CeceWorkspaceIdentity): CeceAppContextPayload {
  const input = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const prefs = (typeof input.preferences === "object" && input.preferences !== null
    ? input.preferences
    : {}) as Record<string, unknown>;
  const rawLeads = Array.isArray(input.leads) ? input.leads.slice(0, TURN_LIMITS.inquiries) : [];

  const leads: CeceAppContextPayload["leads"] = [];
  for (const item of rawLeads) {
    if (typeof item !== "object" || item === null) continue;
    const lead = item as Record<string, unknown>;
    const id = clampText(lead.id, 40);
    if (!id) continue;
    leads.push({
      id,
      buyerName: clampText(lead.buyerName, TURN_LIMITS.nameChars),
      property: clampText(lead.property, 80),
      shortTag: clampText(lead.shortTag, 40),
      status: clampText(lead.status, 20),
    });
  }

  return {
    tenantId: workspace.tenantId,
    firstName: clampText(input.firstName, 40),
    assistantName: workspace.assistantName,
    workspaceName: workspace.workspaceName,
    surface: input.surface === "daylight" ? "daylight" : "evening",
    viewMode: input.viewMode === "mobile" ? "mobile" : "focus",
    orbState: clampText(input.orbState, 20),
    activeLeadId: clampText(input.activeLeadId, 40),
    leads,
    preferences: {
      proactiveCallsEnabled: prefs.proactiveCallsEnabled === true,
      quietHoursEnabled: prefs.quietHoursEnabled === true,
      quietHoursStart: clampText(prefs.quietHoursStart, 8),
      quietHoursEnd: clampText(prefs.quietHoursEnd, 8),
      callMinUrgency: clampText(prefs.callMinUrgency, 20),
    },
  };
}

const VOICE_NAME = /^[\p{L}\p{N} ._-]{1,40}$/u;

/** True for a voice or voice-profile name: letters, digits, spaces and simple punctuation. */
export function isVoiceName(value: unknown): value is string {
  return typeof value === "string" && VOICE_NAME.test(value.trim());
}

/** Shortest name or phrase the assistant may forget by, so a one-letter match cannot empty a workspace's notes. */
const MIN_FORGET_QUERY_CHARS = 3;

/**
 * Checks each action before it is carried out or sent to the app. The model's output is not
 * trusted: text a customer wrote can steer it, so an action is dropped when it names an
 * inquiry that is not on screen, opens anything but a web page, or would wipe notes wholesale.
 */
export function guardActions(
  actions: readonly CeceClientAction[],
  context: CeceAppContextPayload,
): CeceClientAction[] {
  const inquiryIds = new Set(context.leads.map((l) => l.id));
  const guarded: CeceClientAction[] = [];

  for (const action of actions) {
    switch (action.type) {
      case "lead_action":
      case "call_action":
        if (action.buyerId === undefined || inquiryIds.has(action.buyerId)) guarded.push(action);
        break;
      case "browser_action": {
        if (action.operation === "open_url") {
          const target = safeBrowserTarget(action.target);
          if (target) guarded.push({ ...action, target });
        } else if (action.operation === "web_search" || action.operation === "google_maps") {
          const target = clampText(action.target, 200);
          if (target) guarded.push({ ...action, target });
        } else if (action.operation === "copy_clipboard") {
          const target = clampText(action.target, 1000);
          if (target) guarded.push({ ...action, target });
        } else {
          guarded.push({ type: "browser_action", operation: action.operation });
        }
        break;
      }
      case "memory_action": {
        const clientName = clampText(action.clientName, TURN_LIMITS.nameChars) || undefined;
        const fact = clampText(action.fact, TURN_LIMITS.factChars) || undefined;
        if (action.operation === "remember" && !fact) break;
        if (
          action.operation === "forget" &&
          (clientName ?? "").length < MIN_FORGET_QUERY_CHARS &&
          (fact ?? "").length < MIN_FORGET_QUERY_CHARS
        ) {
          break;
        }
        guarded.push({ ...action, clientName, fact });
        break;
      }
      case "update_pref":
        guarded.push({ ...action, voice: isVoiceName(action.voice) ? action.voice.trim() : undefined });
        break;
      case "switch_workspace":
        guarded.push({ type: "switch_workspace", query: clampText(action.query, 80) || undefined });
        break;
      default:
        guarded.push(action);
    }
  }
  return guarded;
}
