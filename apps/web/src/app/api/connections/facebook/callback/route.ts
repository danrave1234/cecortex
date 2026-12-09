import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { completeFacebookConnection, facebookConfig } from "../../../../../lib/connections/facebook";
import { handBackToApp } from "../../../../../lib/connections/appReturn";
import { cookieValue, FACEBOOK_COOKIE, facebookRedirectUri } from "../../../../../lib/connections/routes";
import { getSessionUser } from "../../../../../lib/session";
import { findMemberWorkspace } from "../../../../../lib/userWorkspaces";

export const runtime = "nodejs";

function back(request: Request, outcome: string): NextResponse {
  const response = NextResponse.redirect(new URL(`/app?connection=${encodeURIComponent(outcome)}`, request.url));
  response.cookies.set(FACEBOOK_COOKIE, "", { path: "/api/connections/facebook", maxAge: 0 });
  return response;
}

/**
 * Facebook sends the person back here from its own site, so the request is tied to the sign-in
 * by the state in the HttpOnly cookie set at the start, and to the person by their own session.
 */
export async function GET(request: Request) {
  // Started in the phone app and answered in the system browser: pass the answer back to the app.
  const toApp = handBackToApp(request, "facebook", FACEBOOK_COOKIE);
  if (toApp) return toApp;
  const url = new URL(request.url);
  if (url.searchParams.get("error")) return back(request, "facebook_declined");

  let saved: { s?: unknown; t?: unknown } = {};
  try {
    const raw = cookieValue(request, FACEBOOK_COOKIE);
    saved = raw ? (JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as typeof saved) : {};
  } catch {
    saved = {};
  }
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const matches =
    typeof saved.s === "string" &&
    state.length === saved.s.length &&
    timingSafeEqual(Buffer.from(state), Buffer.from(saved.s));
  if (!matches || !code) return back(request, "facebook_expired");

  const user = await getSessionUser();
  if (!user) return back(request, "facebook_signed_out");
  const workspace = await findMemberWorkspace(user.userId, saved.t);
  const cfg = facebookConfig();
  if (!workspace || !cfg) return back(request, "facebook_failed");

  try {
    const result = await completeFacebookConnection({
      cfg,
      code,
      redirectUri: facebookRedirectUri(request),
      userId: user.userId,
      tenantId: workspace.tenantId,
    });
    if (!result.ok) {
      console.error("[connections] facebook connect failed", result.reason.slice(0, 200));
      return back(request, "facebook_failed");
    }
    return back(request, result.pages > 0 ? "facebook_connected" : "facebook_no_pages");
  } catch (error) {
    console.error("[connections] facebook connect failed", error instanceof Error ? error.message.slice(0, 200) : error);
    return back(request, "facebook_failed");
  }
}
