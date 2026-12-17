import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../../components/auth/AuthShell";
import { NewPasswordForm } from "../../../components/auth/NewPasswordForm";
import { getSessionUser } from "../../../lib/session";
import { getSupabasePublicConfig } from "../../../lib/supabase/config";

export const metadata: Metadata = { title: "Choose a new password | CeCortex" };
export const dynamic = "force-dynamic";

/**
 * Where a password reset link lands. The link has already signed the person in through
 * /auth/callback; without that session there is nothing to reset, so they go back to sign-in.
 */
export default async function ResetPasswordPage() {
  if (!getSupabasePublicConfig()) redirect("/login");
  const user = await getSessionUser();
  if (!user) redirect("/login?error=reset");

  return (
    <AuthShell aside={<Link className="auth-link" href="/app">Skip for now</Link>}>
      <div className="auth-panel">
        <p className="auth-tag">Reset password</p>
        <h1 className="auth-title">
          <span className="auth-serif">Almost there.</span>
          <span className="auth-fade">Choose a new password.</span>
        </h1>
        <p className="auth-lede">For {user.email}.</p>
        <NewPasswordForm />
      </div>
    </AuthShell>
  );
}
