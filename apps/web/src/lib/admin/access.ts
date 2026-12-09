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

export async function getAdmin(): Promise<SessionUser | null> {
  const user = await getSessionUser();
  if (!user || !user.email) return null;
  return adminEmails().has(user.email.toLowerCase()) ? user : null;
}

export async function requireAdmin(): Promise<SessionUser> {
  const admin = await getAdmin();
  if (!admin) notFound();
  return admin;
}
