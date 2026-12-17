import { isCrossSiteRequest } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { PHONE_COOKIE, removeDevice } from "../../../lib/calls/calls";
import { cookieValue } from "../../../lib/connections/routes";
import { createSessionClient } from "../../../lib/supabase/server";

/** Ends the session. POST only, and only from this site, so a link on another page cannot sign someone out. */
export async function POST(request: Request) {
  if (
    isCrossSiteRequest({
      host: request.headers.get("host"),
      origin: request.headers.get("origin"),
      secFetchSite: request.headers.get("sec-fetch-site"),
    })
  ) {
    return NextResponse.json({ error: "Requests from other sites are not accepted." }, { status: 403 });
  }

  const client = await createSessionClient();
  const id = cookieValue(request, PHONE_COOKIE);
  let phoneWarning = false;
  if (id && client) {
    try {
      const { data } = await client.auth.getUser();
      if (data.user) await removeDevice(data.user.id, { id });
      else phoneWarning = true;
    } catch {
      // A calls outage must never prevent someone from signing out on a shared phone.
      phoneWarning = true;
    }
  }
  await client?.auth.signOut({ scope: "local" });
  // 303 turns the form's POST into a GET of the sign-in page.
  const response = NextResponse.redirect(new URL(phoneWarning ? "/login?error=phone" : "/login", request.url), 303);
  if (id && !phoneWarning) response.cookies.set(PHONE_COOKIE, "", { path: "/", maxAge: 0 });
  return response;
}
