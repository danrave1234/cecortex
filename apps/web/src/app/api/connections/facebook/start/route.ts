import { NextResponse } from "next/server";
import { facebookAuthUrl, facebookConfig, facebookSetupMissing, newFacebookState } from "../../../../../lib/connections/facebook";
import { appState, startedInApp } from "../../../../../lib/connections/appReturn";
import { callerAndWorkspace, FACEBOOK_COOKIE, facebookRedirectUri } from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

/** Sends the person to Facebook to choose their Pages and allow read access. */
export async function GET(request: Request) {
  const tenantSlug = new URL(request.url).searchParams.get("tenantId");
  const who = await callerAndWorkspace(request, tenantSlug);
  if (!who.ok) return who.response;
  const cfg = facebookConfig();
  // From the phone app the address comes back as JSON, for the app to open in the system browser.
  const inApp = startedInApp(request);
  if (!cfg || facebookSetupMissing().length > 0) {
    return inApp
      ? NextResponse.json({ outcome: "facebook_unavailable" })
      : NextResponse.redirect(new URL("/app?connection=facebook_unavailable", request.url));
  }
  const state = inApp ? appState(newFacebookState()) : newFacebookState();
  const authUrl = facebookAuthUrl(cfg, facebookRedirectUri(request), state);
  const response = inApp ? NextResponse.json({ url: authUrl }) : NextResponse.redirect(authUrl);
  response.cookies.set(FACEBOOK_COOKIE, Buffer.from(JSON.stringify({ s: state, t: tenantSlug })).toString("base64url"), {
    httpOnly: true,
    secure: !facebookRedirectUri(request).startsWith("http://"),
    sameSite: "lax",
    path: "/api/connections/facebook",
    maxAge: 600,
  });
  return response;
}
