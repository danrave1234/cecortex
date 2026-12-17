import { NextResponse } from "next/server";
import { disconnectFacebook } from "../../../../../lib/connections/facebook";
import { callerAndWorkspace, jsonBody } from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const who = await callerAndWorkspace(request, body.tenantId);
  if (!who.ok) return who.response;
  try {
    await disconnectFacebook(who.access.user.userId, who.workspace.tenantId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[connections]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "disconnect_failed" }, { status: 500 });
  }
}
