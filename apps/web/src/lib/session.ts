import { accountName, readSavedProfile, verifiedAccount } from "./accountProfile";

export interface SessionUser {
  userId: string;
  email: string;
  fullName: string;
  /** False until the address has been confirmed, by its email link or by a provider such as Google. */
  emailConfirmed: boolean;
}

/**
 * The signed-in visitor, or null. `getUser` asks the auth server to confirm the session, so a
 * cookie that was edited or has been revoked is not accepted on its word.
 */
export async function getSessionUser(options?: { readProfile?: boolean }): Promise<SessionUser | null> {
  const account = await verifiedAccount();
  if (!account) return null;
  const { user } = account;
  // Sign-in checks and microphone requests don't need an additional database read.
  const profile = options?.readProfile ? await readSavedProfile(account) : null;
  return {
    userId: user.id,
    email: user.email ?? "",
    fullName: accountName(user, profile?.full_name),
    emailConfirmed: Boolean(user.email_confirmed_at),
  };
}
