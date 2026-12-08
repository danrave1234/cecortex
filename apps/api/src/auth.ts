import { createClient } from "@supabase/supabase-js";

export interface AuthenticatedActor {
  userId: string;
  email: string;
  fullName?: string;
}

export interface AuthVerifier {
  verifyBearerToken(token: string): Promise<AuthenticatedActor | null>;
}

/**
 * Constant-time string comparison using Web Crypto HMAC-SHA256 digests so
 * internal service key verification never leaks secret length or prefix timing.
 */
export async function timingSafeEqualSecret(
  provided: string,
  expected: string,
): Promise<boolean> {
  if (!provided || !expected) {
    return false;
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.generateKey(
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const [sigA, sigB] = await Promise.all([
    crypto.subtle.sign("HMAC", key, encoder.encode(provided)),
    crypto.subtle.sign("HMAC", key, encoder.encode(expected)),
  ]);
  const bytesA = new Uint8Array(sigA);
  const bytesB = new Uint8Array(sigB);
  if (bytesA.length !== bytesB.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function createSupabaseAuthVerifier(
  supabaseUrl: string,
  supabaseKey: string,
): AuthVerifier {
  return {
    async verifyBearerToken(token: string): Promise<AuthenticatedActor | null> {
      const client = createClient(supabaseUrl, supabaseKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
      const { data, error } = await client.auth.getUser(token);
      if (error || !data.user) {
        return null;
      }
      const fullName =
        typeof data.user.user_metadata?.full_name === "string"
          ? data.user.user_metadata.full_name
          : undefined;
      return {
        userId: data.user.id,
        email: data.user.email ?? "",
        fullName,
      };
    },
  };
}
