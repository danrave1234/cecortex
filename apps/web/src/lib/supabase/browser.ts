"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "./config";

/** The browser's Supabase client, used only to start a sign-in. Null when sign-in is not set up. */
export function createSupabaseBrowserClient(): SupabaseClient | null {
  const config = getSupabasePublicConfig();
  return config ? createBrowserClient(config.url, config.publishableKey) : null;
}
