import { timingSafeEqual } from "node:crypto";
import { EventCallRequestSchema } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { ringUser } from "../../../../lib/calls/calls";
import { callsFailure, firstNameOf } from "../../../../lib/calls/routes";
import { jsonBody } from "../../../../lib/connections/routes";
import { createAdminClient } from "../../../../lib/supabase/server";
import { findMemberWorkspace } from "../../../../lib/userWorkspaces";

export const runtime = "nodejs";

/** The events worker (apps/api) proves itself with a shared secret of at least 32 characters. */
function fromEventsWorker(request: Request): boolean {
  const secret = (process.env.CECORTEX_CALLS_SECRET ?? "").trim();
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (secret.length < 32 || given.length !== secret.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(secret));
}

/**
 * Something urgent arrived for a workspace member. Rings them if their own call preferences
 * (urgency threshold, categories, quiet hours, cooldown) allow it; otherwise says why not.
 */
export async function POST(request: Request) {
  if (!fromEventsWorker(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = EventCallRequestSchema.safeParse(await jsonBody(request));
  if (!parsed.success) return NextResponse.json({ error: "invalid_event" }, { status: 400 });
  const { tenantId, userId, event } = parsed.data;
  try {
    // Only an active member of an active workspace is ever rung.
    const workspace = await findMemberWorkspace(userId, tenantId);
    if (!workspace) return NextResponse.json({ error: "unknown_member" }, { status: 404 });
    const profile = await createAdminClient()
      ?.from("profiles")
      .select("full_name")
      .eq("id", userId)
      .maybeSingle();
    const fullName = (profile?.data as { full_name?: string | null } | null)?.full_name ?? "";
    const result = await ringUser({
      tenantId: workspace.tenantId,
      tenantSlug: workspace.slug,
      userId,
      assistantName: workspace.assistantName,
      firstName: firstNameOf(fullName),
      trigger: "event",
      event,
    });
    return NextResponse.json(result);
  } catch (error) {
    return callsFailure(error);
  }
}
