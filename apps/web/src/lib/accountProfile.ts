import { clampText } from "@cecortex/domain";
import type { User } from "@supabase/supabase-js";
import { createSessionClient } from "./supabase/server";

export interface AccountProfile {
  id: string;
  email: string;
  emailConfirmed: boolean;
  fullName: string;
  username: string;
  providers: string[];
  profileUnavailable?: boolean;
}

/** Validate the session with Auth before touching the caller's profile. */
export async function verifiedAccount() {
  const client = await createSessionClient();
  if (!client) return null;
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  return { client, user: data.user };
}

/** OAuth can refresh its own name. CeCortex stores the user's choice separately. */
export function accountName(user: User, savedName?: unknown): string {
  const meta = user.user_metadata;
  return [savedName, meta?.full_name, meta?.name, user.email?.split("@")[0]]
    .map((value) => clampText(value, 120).replace(/\s+/g, " "))
    .find(Boolean) ?? "";
}

export async function readSavedProfile({ client, user }: NonNullable<Awaited<ReturnType<typeof verifiedAccount>>>) {
  try {
    const { data, error } = await client.from("profiles")
      .select("full_name,username")
      .eq("id", user.id)
      .maybeSingle();
    return error ? null : data;
  } catch {
    // A profile outage must not lock the user out of their sign-in settings.
    return null;
  }
}

export async function getAccountProfile(): Promise<AccountProfile | null> {
  const account = await verifiedAccount();
  if (!account) return null;
  const { user } = account;
  const profile = await readSavedProfile(account);
  const providers = new Set<string>();
  for (const identity of user.identities ?? []) providers.add(identity.provider);
  const linked = user.app_metadata?.providers;
  if (Array.isArray(linked)) {
    for (const provider of linked) if (typeof provider === "string") providers.add(provider);
  }
  if (typeof user.app_metadata?.provider === "string") providers.add(user.app_metadata.provider);
  return {
    id: user.id,
    email: user.email ?? "",
    emailConfirmed: Boolean(user.email_confirmed_at),
    fullName: accountName(user, profile?.full_name),
    username: profile?.username ?? "",
    providers: [...providers],
    ...(!profile && { profileUnavailable: true }),
  };
}
