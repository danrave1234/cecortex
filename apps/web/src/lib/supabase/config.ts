import { safeInternalPath } from "@cecortex/domain";

/**
 * Where sign-in is configured. The web app signs people in through Supabase Auth, the same
 * accounts the Workers API verifies and the database's row-level security is written for.
 *
 * The two public values are read by name so the bundler can inline them for the browser.
 */

export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
}

/** The project address and its publishable key, or null when sign-in has not been set up on this server. */
export function getSupabasePublicConfig(): SupabasePublicConfig | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const publishableKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    ""
  ).trim();
  return url && publishableKey ? { url, publishableKey } : null;
}

export const AUTH_PROVIDERS = ["google", "facebook"] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export function isAuthProvider(value: unknown): value is AuthProvider {
  return typeof value === "string" && (AUTH_PROVIDERS as readonly string[]).includes(value);
}

/**
 * The sign-in buttons to show, from NEXT_PUBLIC_AUTH_PROVIDERS ("google" or "google,facebook").
 * A provider must also be switched on in the Supabase project, so a button is only shown for
 * one that has been set up; Google is the default.
 */
export function enabledAuthProviders(): AuthProvider[] {
  const listed = (process.env.NEXT_PUBLIC_AUTH_PROVIDERS ?? "google")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(isAuthProvider);
  const unique = [...new Set(listed)];
  return unique;
}

/** Where to send someone after sign-in: a path inside this app, or the app itself. */
export function safeNextPath(value: unknown, fallback = "/app"): string {
  const path = safeInternalPath(value, fallback);
  const pathname = new URL(path, "https://local.invalid").pathname;
  // A signed-in visitor is redirected out of /login. Sending them straight back loops.
  if (pathname === "/login" || pathname === "/login/" || pathname.startsWith("/auth/")) return fallback;
  return path;
}
