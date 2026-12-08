import { createSessionClient } from "./supabase/server";

export interface SessionUser {
  userId: string;
  email: string;
  fullName: string;
}

/**
 * The signed-in visitor, or null. `getUser` asks the auth server to confirm the session, so a
 * cookie that was edited or has been revoked is not accepted on its word.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const client = await createSessionClient();
  if (!client) return null;

  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;

  const meta = data.user.user_metadata as Record<string, unknown> | null;
  const named = [meta?.full_name, meta?.name].find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  const email = data.user.email ?? "";
  return {
    userId: data.user.id,
    email,
    fullName: (named ?? email.split("@")[0] ?? "").trim().slice(0, 120),
  };
}
