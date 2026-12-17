import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicConfig } from "./lib/supabase/config";

/**
 * Keeps the visitor's session fresh. Access tokens last an hour; this exchanges an expired
 * one for a new one and writes the new cookies before the page or route runs. It decides
 * nothing about access: each page and route checks who the visitor is for itself.
 */
export async function middleware(request: NextRequest) {
  const config = getSupabasePublicConfig();
  if (!config) return NextResponse.next({ request });

  let response = NextResponse.next({ request });
  const client = createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        // The library asks for no-store headers with new cookies, so a cache never serves one visitor's session to another.
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  await client.auth.getUser();
  return response;
}

export const config = {
  // Pages and API routes that depend on who is signed in; static files and the public homepage are skipped.
  // Every page and route that reads the session, so a refreshed sign-in is saved in cookies;
  // server components cannot write them, and a lost refresh signs the user out.
  matcher: ["/app/:path*", "/admin/:path*", "/login/:path*", "/auth/:path*", "/api/cece/:path*", "/api/admin/:path*"],
};
