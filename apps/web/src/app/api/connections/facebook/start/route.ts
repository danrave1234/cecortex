import { NextResponse } from "next/server";
import {
  facebookAuthUrl, facebookConfig, facebookMessengerSetupMissing, facebookSetupMissing, newFacebookState,
} from "../../../../../lib/connections/facebook";
import { appState, startedInApp } from "../../../../../lib/connections/appReturn";
import { callerAndWorkspace, FACEBOOK_COOKIE, facebookRedirectUri } from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

/** Sends the person to Facebook to choose their Pages and allow read access. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const tenantSlug = params.get("tenantId");
  const messenger = params.get("messenger") === "1";
  const who = await callerAndWorkspace(request, tenantSlug);
  if (!who.ok) return who.response;
  const cfg = facebookConfig();
  // From the phone app the address comes back as JSON, for the app to open in the system browser.
  const inApp = startedInApp(request);
  const missing = messenger ? facebookMessengerSetupMissing() : facebookSetupMissing();
  if (!cfg || missing.length > 0) {
    const outcome = messenger ? "facebook_messenger_unavailable" : "facebook_unavailable";
    return inApp
      ? NextResponse.json({ outcome })
      : NextResponse.redirect(new URL(`/app?connection=${outcome}`, request.url));
  }
  const state = inApp ? appState(newFacebookState()) : newFacebookState();
  const authUrl = facebookAuthUrl(cfg, facebookRedirectUri(request), state, messenger);
  const response = inApp ? NextResponse.json({ url: authUrl }) : NextResponse.redirect(authUrl);
  const flow = { s: state, t: who.workspace.tenantId, u: who.access.user.userId, messenger };
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(FACEBOOK_COOKIE, Buffer.from(JSON.stringify(flow)).toString("base64url"), {
    httpOnly: true,
    secure: !facebookRedirectUri(request).startsWith("http://"),
    sameSite: "lax",
    path: "/api/connections/facebook",
    maxAge: 600,
  });
  return response;
}
