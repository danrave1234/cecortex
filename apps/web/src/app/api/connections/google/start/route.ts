import { NextResponse } from "next/server";
import { googleAuthUrl, googleConfig, googleSetupMissing, newOAuthAttempt } from "../../../../../lib/connections/google";
import { appState, startedInApp } from "../../../../../lib/connections/appReturn";
import { callerAndWorkspace, googleRedirectUri, OAUTH_COOKIE } from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

/** Sends the person to Google to choose an account and allow access. */
export async function GET(request: Request) {
  const tenantSlug = new URL(request.url).searchParams.get("tenantId");
  const who = await callerAndWorkspace(request, tenantSlug);
  if (!who.ok) return who.response;
  const cfg = googleConfig();
  // From the phone app the address comes back as JSON, for the app to open in the system browser.
  const inApp = startedInApp(request);
  if (!cfg || googleSetupMissing().length > 0) {
    return inApp
      ? NextResponse.json({ outcome: "google_unavailable" })
      : NextResponse.redirect(new URL("/app?connection=google_unavailable", request.url));
  }
  const attempt = newOAuthAttempt();
  if (inApp) attempt.state = appState(attempt.state);
  const authUrl = googleAuthUrl(cfg, googleRedirectUri(request), attempt.state, attempt.challenge, who.access.user.email);
  const response = inApp ? NextResponse.json({ url: authUrl }) : NextResponse.redirect(authUrl);
  response.headers.set("Cache-Control", "no-store");
  // Bind the verifier to the initiating member and the resolved workspace, even if
  // the user switches accounts or the original slug changes during consent.
  const flow = { s: attempt.state, v: attempt.verifier, u: who.access.user.userId, t: who.workspace.tenantId };
  response.cookies.set(
    OAUTH_COOKIE,
    Buffer.from(JSON.stringify(flow)).toString("base64url"),
    {
      httpOnly: true,
      secure: !googleRedirectUri(request).startsWith("http://"),
      sameSite: "lax",
      path: "/api/connections/google",
      maxAge: 600,
    },
  );
  return response;
}
