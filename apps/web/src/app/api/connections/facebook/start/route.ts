import { NextResponse } from "next/server";
import { facebookAuthUrl, facebookConfig, facebookSetupMissing, newFacebookState } from "../../../../../lib/connections/facebook";
import { callerAndWorkspace, FACEBOOK_COOKIE, facebookRedirectUri } from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

/** Sends the person to Facebook to choose their Pages and allow read access. */
export async function GET(request: Request) {
  const tenantSlug = new URL(request.url).searchParams.get("tenantId");
  const who = await callerAndWorkspace(request, tenantSlug);
  if (!who.ok) return who.response;
  const cfg = facebookConfig();
  if (!cfg || facebookSetupMissing().length > 0) {
    return NextResponse.redirect(new URL("/app?connection=facebook_unavailable", request.url));
  }
  const state = newFacebookState();
  const response = NextResponse.redirect(facebookAuthUrl(cfg, facebookRedirectUri(request), state));
  response.cookies.set(FACEBOOK_COOKIE, Buffer.from(JSON.stringify({ s: state, t: tenantSlug })).toString("base64url"), {
    httpOnly: true,
    secure: !facebookRedirectUri(request).startsWith("http://"),
    sameSite: "lax",
    path: "/api/connections/facebook",
    maxAge: 600,
  });
  return response;
}
