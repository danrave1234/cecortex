import { CeceCallActionSchema } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { readCall, updateCall } from "../../../../lib/calls/calls";
import { callerInWorkspace, callsFailure } from "../../../../lib/calls/routes";
import { jsonBody } from "../../../../lib/connections/routes";

export const runtime = "nodejs";

const CALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ callId: string }> };

/** The call the phone was rung for, read once it is answered: her opening line and what it is about. */
export async function GET(request: Request, { params }: Params) {
  const { callId } = await params;
  if (!CALL_ID.test(callId)) return NextResponse.json({ error: "unknown_call" }, { status: 404 });
  const who = await callerInWorkspace(request, new URL(request.url).searchParams.get("tenantId"));
  if (!who.ok) return who.response;
  try {
    const call = await readCall(who.access.user.userId, who.workspace.tenantId, callId);
    return call ? NextResponse.json({ call }) : NextResponse.json({ error: "unknown_call" }, { status: 404 });
  } catch (error) {
    return callsFailure(error);
  }
}

/** Answer, decline or hang up. */
export async function POST(request: Request, { params }: Params) {
  const { callId } = await params;
  if (!CALL_ID.test(callId)) return NextResponse.json({ error: "unknown_call" }, { status: 404 });
  const body = await jsonBody(request);
  const who = await callerInWorkspace(request, body?.tenantId);
  if (!who.ok) return who.response;
  const action = CeceCallActionSchema.safeParse(body?.action);
  if (!action.success) return NextResponse.json({ error: "invalid_action" }, { status: 400 });
  try {
    const result = await updateCall(who.access.user.userId, who.workspace.tenantId, callId, action.data);
    if (!result.call) return NextResponse.json({ error: "unknown_call" }, { status: 404 });
    return NextResponse.json(result, { status: result.ok ? 200 : 409 });
  } catch (error) {
    return callsFailure(error);
  }
}
