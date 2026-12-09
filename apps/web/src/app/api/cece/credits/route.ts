import { NextResponse } from "next/server";
import { isAdminUser } from "../../../../lib/admin/access";
import { readWorkspaceUsage } from "../../../../lib/assistantUsage";
import { authorizeCeceRequest, resolveWorkspace, unknownWorkspaceResponse } from "../../../../lib/ceceAccess";

export const runtime = "nodejs";

/** A workspace's credit balance, for the app's credits pill. Admins are unlimited. */
export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;
  const workspace = await resolveWorkspace(new URL(request.url).searchParams.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();

  const usage = await readWorkspaceUsage(workspace.tenantId);
  return NextResponse.json(
    { balance: usage?.credits.balance ?? null, unlimited: isAdminUser(access.user) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
