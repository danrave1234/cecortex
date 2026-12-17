import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../../components/auth/AuthShell";
import { SetupForm } from "../../../components/auth/SetupForm";
import { getSessionUser } from "../../../lib/session";
import { getSupabasePublicConfig } from "../../../lib/supabase/config";
import { loadUserWorkspaces } from "../../../lib/userWorkspaces";

export const metadata: Metadata = { title: "Set up your workspace | CeCortex" };
export const dynamic = "force-dynamic";

/** First visit after sign-in: the user names their business and becomes the owner of its workspace. */
export default async function SetupPage() {
  if (!getSupabasePublicConfig()) redirect("/");
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/app/setup");
  if ((await loadUserWorkspaces(user)).length > 0) redirect("/app");

  return (
    <AuthShell
      aside={
        <div className="auth-aside">
          <Link className="auth-link" href="/app/account">Account</Link>
          <form action="/auth/signout" method="post">
            <button type="submit" className="auth-link">Sign out</button>
          </form>
        </div>
      }
    >
      <div className="auth-panel auth-wide">
        <p className="auth-tag">Workspace setup</p>
        <h1 className="auth-title">
          <span className="auth-serif">Tell Cece</span>
          <span className="auth-fade">where she works.</span>
        </h1>
        <p className="auth-lede">
          Only your business name is required. You can add details later in Settings.
        </p>
        <SetupForm />
        <p className="auth-fine auth-who">Signed in as {user.email}</p>
      </div>
    </AuthShell>
  );
}
