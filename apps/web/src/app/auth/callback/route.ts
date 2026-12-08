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
    NextResponse.redirect(new URL(`/login?error=${reason}&next=${encodeURIComponent(next)}`, url.origin));

  // The provider reports a refusal ("access_denied") in the address instead of sending a code.
  if (url.searchParams.get("error")) return failed("cancelled");
  if (!code) return failed("callback");

  const client = await createSessionClient();
  if (!client) return failed("callback");

  const { error } = await client.auth.exchangeCodeForSession(code);
  if (error) return failed("callback");

  return NextResponse.redirect(new URL(next, url.origin));
}
