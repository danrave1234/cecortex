import { isUuid } from "@cecortex/domain";
import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { AUTO_SEND_DAILY_LIMIT } from "../autoActions";
import type { CeceClientAction } from "../ceceActions";
import { createAdminClient } from "../supabase/server";
import { isValidCalendarRange } from "./calendarTime";
import { createCalendarEvent, createGmailDraft, sendGmail, SendLimitReached, type GoogleCapabilities } from "./google";
import { EMAIL_ADDRESS } from "../emailAddress";
import { callerAndWorkspace, jsonBody } from "./routes";

type Write =
  | { kind: "send"; to: string; subject: string; body: string }
  | { kind: "draft"; to?: string; subject: string; body: string }
  | { kind: "event"; title: string; start: string; end: string; timeZone: string;
      attendees: string[]; location?: string; description?: string };

type Kind = Write["kind"];
const table = "google_action_approvals";
const error = (code: string, status = 409) => NextResponse.json({ error: code }, { status });
const optionalText = (v: unknown, max: number) => v === undefined || (typeof v === "string" && v.length <= max);
const address = (v: unknown): v is string => typeof v === "string" && v.length <= 254 && EMAIL_ADDRESS.test(v);

/** Both the proposal and its approval use this exact set and order of fields. */
function writeFor(kind: Kind, value: Record<string, unknown>): Write | null {
  if (kind === "event") {
    const { title, start, end, timeZone, attendees = [], location, description } = value;
    if (typeof title !== "string" || !title.trim() || title.length > 200 ||
        typeof start !== "string" || typeof end !== "string" || typeof timeZone !== "string" ||
        !isValidCalendarRange(start, end, timeZone) ||
        !Array.isArray(attendees) || attendees.length > 10 || !attendees.every(address) ||
        !optionalText(location, 200) || !optionalText(description, 2000)) return null;
    return { kind, title, start, end, timeZone, attendees,
      location: typeof location === "string" ? location : undefined,
      description: typeof description === "string" ? description : undefined };
  }
  const { to, subject, body } = value;
  if (typeof subject !== "string" || subject.length > 200 || /[\r\n]/.test(subject) ||
      typeof body !== "string" || !body.trim() || body.length > 8000) return null;
  if (kind === "send") return address(to) ? { kind, to, subject, body } : null;
  if (to !== undefined && !address(to)) return null;
  return { kind, to, subject, body };
}

function fingerprint(id: string, account: string, write: Write) {
  return createHash("sha256").update(JSON.stringify([id, account, write])).digest("hex");
}

/** Issue a new approval only for a server-guarded chat action, never from a client-supplied request. */
export async function prepareGoogleActions(
  actions: CeceClientAction[], userId: string, tenantId: string, linkedAccount: string | null, capabilities?: GoogleCapabilities,
): Promise<CeceClientAction[]> {
  const rows = [];
  const proposed: CeceClientAction[] = [];
  const seen = new Set<string>();
  for (const action of actions) {
    if (action.type !== "send_email" && action.type !== "propose_event" &&
        !(action.type === "show_draft" && action.kind === "email")) {
      proposed.push(action);
      continue;
    }
    const kind = action.type === "send_email" ? "send" : action.type === "propose_event" ? "event" : "draft";
    const write = writeFor(kind, action);
    if (!write) continue;
    const capability = kind === "send" ? "sendEmail" : kind === "draft" ? "draftEmail" : "createEvent";
    const account = capabilities && !capabilities[capability] ? null : linkedAccount;
    const key = JSON.stringify(write);
    if (seen.has(key)) continue;
    seen.add(key);
    const id = randomUUID();
    const allowAuto = action.type === "show_draft" ? action.autoSave === true : action.auto === true;
    if (account) {
      rows.push({ id, tenant_id: tenantId, user_id: userId, kind, fingerprint: fingerprint(id, account, write), allow_auto: allowAuto });
    }
    const approval = account ? { id, account } : undefined;
    proposed.push(action.type === "show_draft"
      ? { ...action, approval, autoSave: !!approval && allowAuto }
      : { ...action, approval, auto: !!approval && allowAuto });
  }
  if (rows.length) {
    try {
      const result = await createAdminClient()?.from(table).insert(rows);
      if (result && !result.error) return proposed;
    } catch {
      // Keep the draft available to copy. No approval means no provider write.
    }
  }
  return proposed.map((action) => {
    // Missing Google access and a missing approval service require different advice.
    if (!("approval" in action) || !action.approval) return action;
    return action.type === "show_draft"
      ? { ...action, approval: undefined, approvalUnavailable: true, autoSave: false }
      : { ...action, approval: undefined, approvalUnavailable: true, auto: false };
  });
}

// A failed claim blocks the write. A failed receipt lookup cannot tell us whether it ran.
async function ledgerQuery<T>(request: () => PromiseLike<T>): Promise<T | null> {
  try {
    return await request();
  } catch {
    return null;
  }
}

async function execute(write: Write, user: string, tenant: string, account: string) {
  switch (write.kind) {
    case "send": return sendGmail(user, tenant, write, AUTO_SEND_DAILY_LIMIT, account);
    case "draft": return createGmailDraft(user, tenant, write, account);
    case "event": return createCalendarEvent(user, tenant, write, account);
  }
}

function confirmed(kind: Kind, id: string, link?: string | null) {
  return NextResponse.json({ [kind === "send" ? "sent" : kind]: { id, link: link ?? null } },
    { headers: { "Cache-Control": "private, no-store" } });
}

/** Replays and status checks may return a receipt, but never invoke the provider a second time. */
export async function googleAction(request: Request, kind: Kind) {
  const body = await jsonBody(request);
  if (!body) return error("invalid_request", 400);
  const who = await callerAndWorkspace(request, body.tenantId);
  if (!who.ok) return who.response;
  const { approvalId: id, account, mode, proposal } = body;
  if (!isUuid(id) || !address(account) ||
      typeof proposal !== "object" || proposal === null || Array.isArray(proposal) ||
      Object.keys(body).some((field) => !["tenantId", "approvalId", "account", "mode", "proposal"].includes(field)) ||
      (mode !== "manual" && mode !== "automatic" && mode !== "check" && mode !== "cancel_auto")) {
    return error("invalid_approval", 400);
  }
  const write = writeFor(kind, proposal as Record<string, unknown>);
  if (!write) return error(kind === "event" ? "invalid_event" : "invalid_email", 400);
  const userId = who.access.user.userId;
  const tenantId = who.workspace.tenantId;
  const digest = fingerprint(id, account, write);
  const db = createAdminClient();
  if (!db) return error(mode === "check" || mode === "cancel_auto" ? "check_status" : "approval_unavailable", 503);
  const match = { id, user_id: userId, tenant_id: tenantId, kind, fingerprint: digest };
  if (mode === "cancel_auto") {
    const result = await ledgerQuery(() => db.from(table).update({ allow_auto: false }).match(match).eq("state", "pending").select("id").maybeSingle());
    if (!result || result.error || !result.data) return error("check_status");
    return NextResponse.json({ cancelled: true });
  }
  if (mode !== "check") {
    const claim = await ledgerQuery(() => db.rpc("claim_google_action", {
      p_id: id, p_user_id: userId, p_tenant_id: tenantId, p_kind: kind,
      p_fingerprint: digest, p_automatic: mode === "automatic",
    }));
    if (!claim || claim.error) return error("approval_unavailable", 503);
    if (claim.data === "claimed") {
      let result: { id: string; link: string | null };
      try {
        result = await execute(write, userId, tenantId, account);
        if (!result?.id?.trim()) throw new Error("Missing receipt");
      } catch (err) {
        const reason = (err as { reason?: string })?.reason;
        const definite = err instanceof SendLimitReached ||
          ["not_configured", "expired", "not_connected", "missing_scope", "account_changed", "invalid_event", "invalid_email"].includes(reason ?? "");
        // An interrupted response can mean the provider accepted the request.
        await ledgerQuery(() => db.from(table).update({ state: definite ? "failed" : "unconfirmed" }).match(match).eq("state", "processing"));
        if (err instanceof SendLimitReached) return error("send_limit", 429);
        return definite ? error("google_" + reason) : error("unconfirmed", 502);
      }
      const receipt = await ledgerQuery(() => db.from(table).update({ state: "confirmed", provider_id: result.id })
        .match(match).eq("state", "processing").select("id").maybeSingle());
      if (!receipt || receipt.error || !receipt.data) return error("unconfirmed", 502);
      return confirmed(kind, result.id, result.link);
    }
    if (claim.data !== "confirmed") {
      return error(["processing", "failed", "unconfirmed", "needs_review", "expired_approval"].includes(claim.data) ? claim.data : "invalid_approval");
    }
  }
  const receipt = await ledgerQuery(() => db.from(table).select("state,provider_id").match(match).maybeSingle());
  if (!receipt || receipt.error) return error("check_status", 503);
  if (!receipt.data) return error("invalid_approval");
  const { state, provider_id: providerId } = receipt.data;
  if (state !== "confirmed") return error(state);
  return providerId ? confirmed(kind, providerId) : error("unconfirmed", 502);
}
