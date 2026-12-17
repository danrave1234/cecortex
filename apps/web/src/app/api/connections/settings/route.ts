import { NextResponse } from "next/server";
import { readAutoActions, saveAutoActions, type AutoActions } from "../../../../lib/autoActions";
import { callerAndWorkspace, jsonBody } from "../../../../lib/connections/routes";

export const runtime = "nodejs";

/** What the signed-in person lets Cece do without asking. Their own choice, for themselves only. */
export async function GET(request: Request) {
  const who = await callerAndWorkspace(request, new URL(request.url).searchParams.get("tenantId"));
  if (!who.ok) return who.response;
  try {
    const autoActions = await readAutoActions(who.access.user.userId, true);
    return NextResponse.json({ autoActions }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "settings_unavailable" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const who = await callerAndWorkspace(request, body.tenantId);
  if (!who.ok) return who.response;
  const changes = body.autoActions;
  const keys = ["sendEmail", "addEvent", "saveDraft"];
  if (
    !changes ||
    typeof changes !== "object" ||
    Array.isArray(changes) ||
    !Object.keys(changes).length ||
    Object.entries(changes).some(([key, value]) => !keys.includes(key) || typeof value !== "boolean")
  ) {
    return NextResponse.json({ error: "invalid_settings" }, { status: 400 });
  }
  const userId = who.access.user.userId;
  try {
    // A full preset is a single profile update, even if a previous read failed.
    const next =
      Object.keys(changes).length === keys.length
        ? (changes as AutoActions)
        : { ...(await readAutoActions(userId, true)), ...changes };
    return NextResponse.json({ autoActions: await saveAutoActions(userId, next) });
  } catch {
    return NextResponse.json({ error: "settings_failed" }, { status: 503 });
  }
}
