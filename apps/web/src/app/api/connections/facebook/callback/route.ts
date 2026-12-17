import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { completeFacebookConnection, facebookConfig, facebookMessengerSetupMissing } from "../../../../../lib/connections/facebook";
import { handBackToApp } from "../../../../../lib/connections/appReturn";
import { cookieValue, FACEBOOK_COOKIE, facebookRedirectUri } from "../../../../../lib/connections/routes";
import { getSessionUser } from "../../../../../lib/session";
import { findMemberWorkspace } from "../../../../../lib/userWorkspaces";

export const runtime = "nodejs";

function back(request: Request, outcome: string): NextResponse {
  const response = NextResponse.redirect(new URL(`/app?connection=${encodeURIComponent(outcome)}`, request.url));
  response.headers.set("Cache-Control", "no-store");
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

  let saved: { s?: unknown; t?: unknown; u?: unknown; messenger?: unknown } = {};
  try {
    const raw = cookieValue(request, FACEBOOK_COOKIE);
    saved = raw ? (JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) ?? {}) : {};
  } catch {
    saved = {};
  }
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const matches =
    typeof saved.s === "string" &&
    state.length > 0 && Buffer.byteLength(state) === Buffer.byteLength(saved.s) &&
    timingSafeEqual(Buffer.from(state), Buffer.from(saved.s));
  if (!matches || !code) return back(request, "facebook_expired");

  const user = await getSessionUser();
  if (!user || user.userId !== saved.u) return back(request, "facebook_signed_out");
  const workspace = await findMemberWorkspace(user.userId, saved.t);
  const cfg = facebookConfig();
  if (!workspace || workspace.tenantId !== saved.t || !cfg) return back(request, "facebook_failed");
  const messenger = saved.messenger === true;
  if (messenger && facebookMessengerSetupMissing().length) return back(request, "facebook_messenger_unavailable");

  try {
    const result = await completeFacebookConnection({
      cfg,
      code,
      redirectUri: facebookRedirectUri(request),
      userId: user.userId,
      tenantId: workspace.tenantId,
      messenger,
    });
    if (!result.ok) {
      if (result.reason === "messenger_missing") return back(request, "facebook_messenger_missing");
      console.error("[connections] facebook connect failed", result.reason);
      return back(request, "facebook_failed");
    }
    if (result.messengerAvailable) return back(request, "facebook_messenger_connected");
    return back(request, result.pages > 0 ? "facebook_connected" : "facebook_no_pages");
  } catch {
    console.error("[connections] facebook connect failed");
    return back(request, "facebook_failed");
  }
}
