import { isCrossSiteRequest } from "@cecortex/domain";
import { NextResponse } from "next/server";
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
  await client?.auth.signOut();
  // 303 turns the form's POST into a GET of the sign-in page.
  return NextResponse.redirect(new URL("/login", request.url), 303);
}
