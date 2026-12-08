import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabasePublicConfig } from "./config";

/**
 * A Supabase client that acts as the signed-in visitor, reading their session from cookies.
 * Null when sign-in is not set up. A new one is made for every request.
 */
export async function createSessionClient(): Promise<SupabaseClient | null> {
  const config = getSupabasePublicConfig();
  if (!config) return null;
  const store = await cookies();

  return createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            store.set(name, value, options);
          }
        } catch {
          // A page being rendered cannot set cookies. The middleware refreshes the session on
          // the next request, so nothing is lost by skipping the write here.
        }
      },
    },
  });
}

/**
 * A client with the service role, which bypasses row-level security. It never leaves the
 * server, and every caller must first establish who the visitor is and filter by their
 * tenant itself. Null when the service key is not set.
 */
export function createAdminClient(): SupabaseClient | null {
  const config = getSupabasePublicConfig();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!config || !serviceRoleKey) return null;
  return createClient(config.url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
