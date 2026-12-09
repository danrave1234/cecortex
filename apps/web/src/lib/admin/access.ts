import { notFound } from "next/navigation";
import { getSessionUser, type SessionUser } from "../session";

/**
 * Admins are listed by email in ADMIN_EMAILS, a server-only setting. Everyone else, signed in
 * or not, gets a plain 404 from every admin page and action, so the dashboard's existence is
 * not advertised.
 */
function adminEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email.includes("@")),
  );
}

/** True when an email is listed in ADMIN_EMAILS. */
export function isAdminEmail(email: string | null | undefined): boolean {
  return Boolean(email) && adminEmails().has(email!.toLowerCase());
}

/**
 * True for a CeCortex admin: a listed email that has been confirmed. Without the confirmation
 * check, anyone could sign up with an admin's address and be treated as one before confirming.
 */
export function isAdminUser(user: Pick<SessionUser, "email" | "emailConfirmed"> | null | undefined): boolean {
  return Boolean(user?.emailConfirmed) && isAdminEmail(user?.email);
}

export async function getAdmin(): Promise<SessionUser | null> {
  const user = await getSessionUser();
  return isAdminUser(user) ? user : null;
}

export async function requireAdmin(): Promise<SessionUser> {
  const admin = await getAdmin();
  if (!admin) notFound();
  return admin;
}
