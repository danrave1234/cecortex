import { NextResponse } from "next/server";
import { authorizeCeceRequest, isLocalDevelopment, resolveWorkspace, type CeceAccess, type CeceWorkspaceIdentity } from "../ceceAccess";
import { siteUrl } from "../siteUrl";

/** Where Google sends the person back: this machine in development, the public site otherwise. */
export function googleRedirectUri(request: Request): string {
  const host = request.headers.get("host") ?? "";
  const base = isLocalDevelopment(request) ? `http://${host}` : siteUrl();
  return `${base}/api/connections/google/callback`;
}

export const OAUTH_COOKIE = "cecortex_google_oauth";

/** Where Facebook sends the person back: this machine in development, the public site otherwise. */
export function facebookRedirectUri(request: Request): string {
  const host = request.headers.get("host") ?? "";
  const base = isLocalDevelopment(request) ? `http://${host}` : siteUrl();
  return `${base}/api/connections/facebook/callback`;
}

export const FACEBOOK_COOKIE = "cecortex_facebook_oauth";

/** The value of one cookie from a request, or undefined. */
export function cookieValue(request: Request, name: string): string | undefined {
  return request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/** The signed-in caller and the workspace they named, or the response to send instead. */
export async function callerAndWorkspace(
  request: Request,
  tenantId: unknown,
): Promise<
  | { ok: true; access: Extract<CeceAccess, { ok: true }>; workspace: CeceWorkspaceIdentity }
  | { ok: false; response: NextResponse }
> {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return { ok: false, response: access.response };
  const workspace = await resolveWorkspace(tenantId, access);
  if (!workspace) return { ok: false, response: NextResponse.json({ error: "Unknown workspace." }, { status: 403 }) };
  return { ok: true, access, workspace };
}

export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = (await request.json()) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}


export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

