import { NextResponse } from "next/server";
import { listDevices, ringUser } from "../../../lib/calls/calls";
import { pushReadiness } from "../../../lib/calls/push";
import { callerInWorkspace, callsFailure, firstNameOf } from "../../../lib/calls/routes";
import { jsonBody } from "../../../lib/connections/routes";

export const runtime = "nodejs";

/** Whether calls can ring: the server's push keys, and the caller's phones that can ring. */
export async function GET(request: Request) {
  const who = await callerInWorkspace(request, new URL(request.url).searchParams.get("tenantId"));
  if (!who.ok) return who.response;
  try {
    return NextResponse.json({
      pushReady: pushReadiness(),
      devices: await listDevices(who.access.user.userId, who.workspace.tenantId),
    });
  } catch (error) {
    return callsFailure(error);
  }
}

/** "Call me now": rings the caller's own phones with a test call. */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  const who = await callerInWorkspace(request, body?.tenantId);
  if (!who.ok) return who.response;
  try {
    const result = await ringUser({
      tenantId: who.workspace.tenantId,
      tenantSlug: who.workspace.slug,
      userId: who.access.user.userId,
      assistantName: who.workspace.assistantName,
      firstName: firstNameOf(who.access.user.fullName),
      trigger: "test",
    });
    return NextResponse.json(result, { status: result.rang ? 200 : 409 });
  } catch (error) {
    return callsFailure(error);
  }
}
