import { NextResponse } from "next/server";
import { googleAuthUrl, googleConfig, googleSetupMissing, newOAuthAttempt } from "../../../../../lib/connections/google";
import { callerAndWorkspace, googleRedirectUri, OAUTH_COOKIE } from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

/** Sends the person to Google to choose an account and allow access. */
export async function GET(request: Request) {
  const tenantSlug = new URL(request.url).searchParams.get("tenantId");
  const who = await callerAndWorkspace(request, tenantSlug);
  if (!who.ok) return who.response;
  const cfg = googleConfig();
  if (!cfg || googleSetupMissing().length > 0) {
    return NextResponse.redirect(new URL("/app?connection=google_unavailable", request.url));
  }
  const attempt = newOAuthAttempt();
  const response = NextResponse.redirect(
    googleAuthUrl(cfg, googleRedirectUri(request), attempt.state, attempt.challenge, who.access.user.email),
  );
  // The state and PKCE verifier stay in an HttpOnly cookie for ten minutes, only for the callback.
  response.cookies.set(
    OAUTH_COOKIE,
    Buffer.from(JSON.stringify({ s: attempt.state, v: attempt.verifier, t: tenantSlug })).toString("base64url"),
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
