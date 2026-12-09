import { NextResponse } from "next/server";
import { readAutoActions, saveAutoActions } from "../../../../lib/autoActions";
import { callerAndWorkspace, jsonBody } from "../../../../lib/connections/routes";

export const runtime = "nodejs";

/** What the signed-in person lets Cece do without asking. Their own choice, for themselves only. */
export async function GET(request: Request) {
  const who = await callerAndWorkspace(request, new URL(request.url).searchParams.get("tenantId"));
  if (!who.ok) return who.response;
  return NextResponse.json({ autoActions: await readAutoActions(who.access.user.userId) });
}

export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const who = await callerAndWorkspace(request, body.tenantId);
  if (!who.ok) return who.response;
  try {
    const current = await readAutoActions(who.access.user.userId);
    const patch = (typeof body.autoActions === "object" && body.autoActions !== null ? body.autoActions : {}) as Record<string, unknown>;
    const next = {
      sendEmail: typeof patch.sendEmail === "boolean" ? patch.sendEmail : current.sendEmail,
      addEvent: typeof patch.addEvent === "boolean" ? patch.addEvent : current.addEvent,
      saveDraft: typeof patch.saveDraft === "boolean" ? patch.saveDraft : current.saveDraft,
    };
    return NextResponse.json({ autoActions: await saveAutoActions(who.access.user.userId, next) });
  } catch (error) {
    console.error("[connections] settings", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "settings_failed" }, { status: 500 });
  }
}
