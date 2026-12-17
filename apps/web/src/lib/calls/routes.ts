import { NextResponse } from "next/server";
import { authorizeCeceRequest, type CeceAccess } from "../ceceAccess";
import { findMemberWorkspace, type MemberWorkspace } from "../userWorkspaces";

/** The signed-in caller and the workspace they named (by slug or id), or the response to send instead. */
export async function callerInWorkspace(
  request: Request,
  tenant: unknown,
): Promise<
  | { ok: true; access: Extract<CeceAccess, { ok: true }>; workspace: MemberWorkspace }
  | { ok: false; response: NextResponse }
> {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return { ok: false, response: access.response };
  const workspace = await findMemberWorkspace(access.user.userId, tenant);
  if (!workspace) return { ok: false, response: NextResponse.json({ error: "Unknown workspace." }, { status: 403 }) };
  return { ok: true, access, workspace };
}

export function firstNameOf(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? "";
}

/** Storage errors are logged in full; the caller only learns that calls are unavailable. */
export function callsFailure(error: unknown): NextResponse {
  console.error("[calls]", error instanceof Error ? error.message.slice(0, 300) : error);
  return NextResponse.json({ error: "calls_unavailable" }, { status: 503 });
}
