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
import { EMAIL_ADDRESS } from "./emailAddress";
import { getSessionUser, type SessionUser } from "./session";
import { getSupabasePublicConfig } from "./supabase/config";
import { findMemberWorkspace, type MemberWorkspace } from "./userWorkspaces";
import { isValidCalendarRange } from "./connections/calendarTime";

/**
 * The one place every assistant route decides who may call it and for which workspace.
 *
 * Only a signed-in visitor may call them, and only for a workspace they are an active member
 * of. There is no demo workspace and no sample data. No route reads a tenant from anywhere
 * but `resolveWorkspace`.
 */

export type CeceRouteKind = "tasks" | "chat" | "speech" | "listen" | "memory" | "config";

const MINUTE_MS = 60_000;

/** Requests per minute per caller, and the largest body accepted, for each kind of route. */
export const ROUTE_LIMITS: Record<CeceRouteKind, { perMinute: number; maxBodyBytes: number }> = {
  tasks: { perMinute: 30, maxBodyBytes: 110_000 },
  chat: { perMinute: 30, maxBodyBytes: 64_000 },
  speech: { perMinute: 60, maxBodyBytes: 8_000 },
  // The wake watcher sends a short clip each time it hears a voice, so listening needs more room.
  // Under Vercel's 4.5 MB request limit, which would otherwise refuse the clip itself.
  listen: { perMinute: 120, maxBodyBytes: 4_000_000 },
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

export type CeceAccess =
  | {
      ok: true;
      user: SessionUser;
      /** The developer's own machine. */
      localDevelopment: boolean;
    }
  | { ok: false; response: NextResponse };

function deny(status: number, error: string, headers?: Record<string, string>): CeceAccess {
  return { ok: false, response: NextResponse.json({ error }, { status, headers }) };
}

/** True on the developer's own machine. A production build never counts, whatever its Host header says. */
export function isLocalDevelopment(request: Request): boolean {
  return process.env.NODE_ENV !== "production" && isLoopbackHost(request.headers.get("host"));
}

export async function authorizeCeceRequest(request: Request, kind: CeceRouteKind): Promise<CeceAccess> {
  if (
    isCrossSiteRequest({
      host: request.headers.get("host"),
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
    })
  ) {
    return deny(403, "Requests from other sites are not accepted.");
  }

  const declaredBytes = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredBytes) && declaredBytes > ROUTE_LIMITS[kind].maxBodyBytes) {
    return deny(413, "Request is too large.");
  }

  const user = getSupabasePublicConfig()
    ? await getSessionUser({ readProfile: kind === "chat" || kind === "config" })
    : null;
  if (!user) return deny(401, "Sign in to use the assistant.");

  // Counted per account, so people behind one address do not share a limit.
  const decision = limiterFor(kind).take(`user:${user.userId}`, Date.now());
  if (!decision.allowed) {
    return deny(429, "Too many requests. Try again shortly.", {
      "Retry-After": String(Math.ceil(decision.retryAfterMs / 1000)),
    });
  }
  return { ok: true, user, localDevelopment: isLocalDevelopment(request) };
}

/** What the server itself knows about a workspace. The assistant's identity is taken from here, not from the caller. */
export interface CeceWorkspaceIdentity {
  tenantId: string;
  workspaceName: string;
  assistantName: string;
  /** The caller's role in the workspace. */
  role: string;
  memoryAccess: MemberWorkspace["memoryAccess"];
}

/**
 * The workspace a request names, or null when the caller may not use it. Memory is only ever
 * read or written under the `tenantId` returned here, which is the workspace's database id.
 */
export async function resolveWorkspace(
  requested: unknown,
  access: Extract<CeceAccess, { ok: true }>,
): Promise<CeceWorkspaceIdentity | null> {
  if (!isTenantSlug(requested)) return null;

  const member = await findMemberWorkspace(access.user.userId, requested);
  return member
    ? {
        tenantId: member.tenantId,
        workspaceName: member.name,
        assistantName: member.assistantName,
        role: member.role,
        memoryAccess: member.memoryAccess,
      }
    : null;
}

/** Roles that may change a workspace's assistant, as the database's assistant:manage permission allows. */
export function canManageAssistant(workspace: CeceWorkspaceIdentity): boolean {
  return workspace.role === "owner" || workspace.role === "admin";
}

export function unknownWorkspaceResponse(): NextResponse {
  return NextResponse.json({ error: "Unknown workspace." }, { status: 403 });
}

/**
 * Rebuilds the app context from a request into a known shape. Every string is cut to a
 * length, and the workspace and assistant names come from the server's own record so a caller
 * cannot rename the assistant or the business it serves. No channel delivers inquiries yet, so
 * the list is always empty whatever the caller sends: a page cannot put made-up ones in front
 * of the model.
 */
export function buildChatContext(raw: unknown, workspace: CeceWorkspaceIdentity): CeceAppContextPayload {
  const input = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const prefs = (typeof input.preferences === "object" && input.preferences !== null
    ? input.preferences
    : {}) as Record<string, unknown>;

  return {
    tenantId: workspace.tenantId,
    firstName: clampText(input.firstName, 40),
    assistantName: workspace.assistantName,
    workspaceName: workspace.workspaceName,
    surface: input.surface === "daylight" ? "daylight" : "evening",
    viewMode: "focus",
    orbState: clampText(input.orbState, 20),
    activeLeadId: "",
    leads: [],
    preferences: {
      proactiveCallsEnabled: prefs.proactiveCallsEnabled === true,
      quietHoursEnabled: prefs.quietHoursEnabled === true,
      quietHoursStart: clampText(prefs.quietHoursStart, 8),
      quietHoursEnd: clampText(prefs.quietHoursEnd, 8),
      callMinUrgency: clampText(prefs.callMinUrgency, 20),
    },
  };
}

// Letters, digits and simple punctuation, plus ":" for Voicebox's built-in voices ("kokoro:af_heart").
const VOICE_NAME = /^[\p{L}\p{N} ._:-]{1,64}$/u;

/** True for a voice or voice-profile name: letters, digits, spaces and simple punctuation. */
export function isVoiceName(value: unknown): value is string {
  return typeof value === "string" && VOICE_NAME.test(value.trim());
}

/** Shortest name or phrase the assistant may forget by, so a one-letter match cannot empty a workspace's notes. */
const MIN_FORGET_QUERY_CHARS = 3;

/**
 * Checks each action before it is carried out or sent to the app. The model's output is not
 * trusted: text a customer wrote can steer it, so an action is dropped when it opens anything
 * but a web page or would wipe notes wholesale.
 */
export function guardActions(actions: readonly CeceClientAction[]): CeceClientAction[] {
  const guarded: CeceClientAction[] = [];

  for (const action of actions) {
    switch (action.type) {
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
      case "show_draft": {
        // Shown to the user only; nothing is sent. The address is kept only if it looks like one.
        const body = typeof action.body === "string" ? action.body.trim().slice(0, 4000) : "";
        if (!body) break;
        const to = clampText(action.to, 254);
        guarded.push({
          type: "show_draft",
          kind: action.kind === "message" || action.kind === "post" || action.kind === "document" ? action.kind : "email",
          to: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) ? to : undefined,
          subject: clampText(action.subject, 200),
          body,
        });
        break;
      }
      case "show_answer": {
        const body = typeof action.body === "string" ? action.body.trim().slice(0, 6000) : "";
        if (body) guarded.push({ type: "show_answer", title: clampText(action.title, 120) || "Answer", body });
        break;
      }
      case "save_note": {
        // Saved by the chat route, which cleans and caps it again; anything empty is dropped here.
        const body = typeof action.body === "string" ? action.body.trim().slice(0, 4000) : "";
        const title = clampText(action.title, 120);
        if (body || title) guarded.push({ type: "save_note", title, body });
        break;
      }
      case "read_page":
        // Only the server makes these, after reading the page; one from the model is dropped.
        break;
      case "used_tool":
        // Only the server makes these, from the tools it ran; one from the model is dropped.
        break;
      case "send_email": {
        // Only one plain address, and never "auto" from the model: the server decides that.
        const to = clampText(action.to, 254);
        const body = typeof action.body === "string" ? action.body.trim().slice(0, 8000) : "";
        if (!EMAIL_ADDRESS.test(to) || !body) break;
        guarded.push({ type: "send_email", to, subject: clampText(action.subject, 200), body });
        break;
      }
      case "cancel_pending":
        guarded.push({ type: "cancel_pending" });
        break;
      case "propose_event": {
        const title = clampText(action.title, 200);
        const attendees = action.attendees ?? [];
        if (!title || !isValidCalendarRange(action.start, action.end, action.timeZone) ||
            attendees.length > 10 || attendees.some((a) => !EMAIL_ADDRESS.test(a))) break;
        guarded.push({
          type: "propose_event",
          title,
          start: action.start,
          end: action.end,
          timeZone: clampText(action.timeZone, 64) || "UTC",
          location: clampText(action.location, 200) || undefined,
          attendees,
          description: typeof action.description === "string" ? action.description.slice(0, 2000) : undefined,
        });
        break;
      }
      case "close_cards":
        guarded.push({ type: "close_cards", which: action.which === "made" || action.which === "did" ? action.which : "all" });
        break;
      default:
        guarded.push(action);
    }
  }
  return guarded;
}
