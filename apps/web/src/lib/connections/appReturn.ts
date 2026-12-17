import { NextResponse } from "next/server";
import { cookieValue } from "./routes";

/**
 * Connecting from the CeCortex phone app. Google and Facebook refuse to sign in inside an app's
 * web view, so the app opens the sign-in in the system browser instead
 * (lib/nativeShell.ts, connectInSystemBrowser). The start request runs in the web view and sets
 * the usual one-time cookie there; its state is marked as coming from the app.
 *
 * The provider then sends the browser, which has neither that cookie nor the user's session, to
 * the callback. The callback hands the answer back to the app at com.cecortex.app://oauth/…, and
 * the app replays it in the web view, where the cookie check and the user's session apply as
 * for any other sign-in. An app that intercepted the address gets nothing it can use: Google's
 * code needs the PKCE verifier and both need the state, which live only in that cookie.
 */

const APP_STATE_PREFIX = "n.";
export const APP_RETURN_BASE = "com.cecortex.app://oauth";

/** A state for a sign-in started in the app. "." never appears in a base64url state. */
export function appState(state: string): string {
  return `${APP_STATE_PREFIX}${state}`;
}

export function startedInApp(request: Request): boolean {
  return new URL(request.url).searchParams.get("app") === "1";
}

/**
 * When the provider's answer reached the system browser rather than the app's web view, the
 * response that passes it to the app. Null when the callback should go on as usual.
 */
export function handBackToApp(request: Request, provider: "google" | "facebook", cookieName: string): NextResponse | null {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";
  if (!state.startsWith(APP_STATE_PREFIX) || cookieValue(request, cookieName)) return null;
  const params = new URLSearchParams();
  for (const key of ["code", "state", "error"]) {
    const value = url.searchParams.get(key);
    if (value) params.set(key, value);
  }
  return new NextResponse(null, {
    status: 302,
    headers: { Location: `${APP_RETURN_BASE}/${provider}?${params.toString()}`, "Cache-Control": "no-store" },
  });
}
