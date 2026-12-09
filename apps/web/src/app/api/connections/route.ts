import { NextResponse } from "next/server";
import { googleSetupMissing, googleStatus } from "../../../lib/connections/google";
import { callerAndWorkspace } from "../../../lib/connections/routes";

export const runtime = "nodejs";

/** The caller's connections in a workspace, and what the server still needs before Google works. */
export async function GET(request: Request) {
  const who = await callerAndWorkspace(request, new URL(request.url).searchParams.get("tenantId"));
  if (!who.ok) return who.response;
  const missing = googleSetupMissing();
  try {
    const google = missing.length === 0 ? await googleStatus(who.access.user.userId, who.workspace.tenantId) : null;
    return NextResponse.json({ google: { available: missing.length === 0, missing, status: google } });
  } catch (error) {
    console.error("[connections]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "connections_unavailable" }, { status: 500 });
  }
}
