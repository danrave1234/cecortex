import { NextResponse } from "next/server";
import { loadCreditState } from "../../../../lib/assistantUsage";
import { authorizeCeceRequest, resolveWorkspace, unknownWorkspaceResponse } from "../../../../lib/ceceAccess";

export const runtime = "nodejs";

/** A workspace's credit balance and Credit saver state, for the app. Admins are unlimited. */
export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;
  const workspace = await resolveWorkspace(new URL(request.url).searchParams.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();

  const state = await loadCreditState(workspace, access);
  return NextResponse.json(
    { balance: state.balance, unlimited: state.unlimited, saver: state.saver },
    { headers: { "Cache-Control": "no-store" } },
  );
}
