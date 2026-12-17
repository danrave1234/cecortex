import { NextResponse } from "next/server";
import { safeNextPath } from "../../../lib/supabase/config";
import { createSessionClient } from "../../../lib/supabase/server";

/**
 * Where Google or Facebook sends the visitor back. The one-time code in the address is
 * exchanged on the server for a session, which is stored in cookies the browser's scripts
 * never handle.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeNextPath(url.searchParams.get("next"));
  const code = url.searchParams.get("code");

  const failed = (reason: "callback" | "cancelled") =>
    NextResponse.redirect(new URL(
      next === "/login/reset" ? "/login?error=reset" : `/login?error=${reason}&next=${encodeURIComponent(next)}`,
      url.origin,
    ));

  // The provider reports a refusal ("access_denied") in the address instead of sending a code.
  const providerError = url.searchParams.get("error");
  if (providerError) {
    if (next !== "/login/reset" && url.searchParams.get("error_code") === "otp_expired") {
      return NextResponse.redirect(new URL("/login?error=link", url.origin));
    }
    // A refusal is the user's choice; anything else (such as a Facebook account without an
    // email address) is worth seeing in the logs.
    if (providerError !== "access_denied") {
      console.error("[auth] provider sign-in failed");
    }
    return failed(providerError === "access_denied" ? "cancelled" : "callback");
  }
  if (!code) return failed("callback");

  const client = await createSessionClient();
  if (!client) return failed("callback");

  const { error } = await client.auth.exchangeCodeForSession(code)
    .catch(() => ({ error: { status: 503, code: "unavailable" } }));
  if (error) {
    console.error("[auth] code exchange failed", { status: error.status, code: error.code });
    return failed("callback");
  }

  return NextResponse.redirect(new URL(next, url.origin));
}
