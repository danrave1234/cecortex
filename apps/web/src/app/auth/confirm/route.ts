import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { safeNextPath } from "../../../lib/supabase/config";
import { createSessionClient } from "../../../lib/supabase/server";

const EMAIL_LINK_TYPES: readonly EmailOtpType[] = ["signup", "recovery", "email", "email_change", "invite", "magiclink"];

/**
 * Where links in sign-up and password-reset emails land. The link carries a one-time token
 * hash that the server checks directly, so it works when opened on another device or in a
 * phone's mail app; the code-exchange callback only worked in the browser that asked for it.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const next = type === "recovery" ? "/login/reset" : safeNextPath(url.searchParams.get("next"));

  const failed = () => NextResponse.redirect(new URL(
    type === "recovery" ? "/login?error=reset" : "/login?error=link",
    url.origin,
  ));
  if (!tokenHash || !type || !EMAIL_LINK_TYPES.includes(type)) return failed();

  const client = await createSessionClient();
  if (!client) return failed();

  const { error } = await client.auth.verifyOtp({ type, token_hash: tokenHash })
    .catch(() => ({ error: { status: 503, code: "unavailable" } }));
  if (error) {
    console.error("[auth] email link failed", { type, status: error.status, code: error.code });
    return failed();
  }
  return NextResponse.redirect(new URL(next, url.origin));
}
