import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { completeGoogleConnection, googleConfig } from "../../../../../lib/connections/google";
import { handBackToApp } from "../../../../../lib/connections/appReturn";
import { cookieValue, googleRedirectUri, OAUTH_COOKIE } from "../../../../../lib/connections/routes";
import { getSessionUser } from "../../../../../lib/session";
import { findMemberWorkspace } from "../../../../../lib/userWorkspaces";

export const runtime = "nodejs";

function back(request: Request, outcome: string): NextResponse {
  const response = NextResponse.redirect(new URL(`/app?connection=${encodeURIComponent(outcome)}`, request.url));
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(OAUTH_COOKIE, "", { path: "/api/connections/google", maxAge: 0 });
  return response;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Google sends the person back here. This request comes from Google's site, so instead of the
 * same-site check it is tied to the sign-in by the state in the HttpOnly cookie set at the start,
 * and to the person by their own session.
 */
export async function GET(request: Request) {
  // Started in the phone app and answered in the system browser: pass the answer back to the app.
  const toApp = handBackToApp(request, "google", OAUTH_COOKIE);
  if (toApp) return toApp;
  const url = new URL(request.url);
  if (url.searchParams.get("error")) return back(request, "google_declined");

  const cookie = cookieValue(request, OAUTH_COOKIE);
  let saved: { s?: unknown; v?: unknown; t?: unknown; u?: unknown } = {};
  try {
    saved = cookie ? (JSON.parse(Buffer.from(cookie, "base64url").toString("utf8")) ?? {}) : {};
  } catch {
    saved = {};
  }
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  if (typeof saved.s !== "string" || typeof saved.v !== "string" || !saved.v ||
      typeof saved.u !== "string" || typeof saved.t !== "string" ||
      !state || !code || !sameText(saved.s, state)) {
    return back(request, "google_expired");
  }

  try {
    const user = await getSessionUser();
    if (!user || user.userId !== saved.u) return back(request, "google_signed_out");
    const workspace = await findMemberWorkspace(user.userId, saved.t);
    const cfg = googleConfig();
    if (!workspace || workspace.tenantId !== saved.t || !cfg) return back(request, "google_failed");

    const result = await completeGoogleConnection({
      cfg,
      code,
      verifier: saved.v,
      redirectUri: googleRedirectUri(request),
      userId: user.userId,
      tenantId: workspace.tenantId,
    });
    if (!result.ok) console.error("[connections] google connect failed");
    return back(request, result.ok ? "google_connected" : "google_failed");
  } catch {
    console.error("[connections] google connect failed");
    return back(request, "google_failed");
  }
}
