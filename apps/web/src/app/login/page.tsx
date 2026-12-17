import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../components/auth/AuthShell";
import { SignInPanel } from "../../components/auth/SignInPanel";
import { CONTACT } from "../../lib/creditTopUps";
import { getSessionUser } from "../../lib/session";
import { initialSignInStep } from "../../lib/signInSteps";
import { enabledAuthProviders, getSupabasePublicConfig, safeNextPath } from "../../lib/supabase/config";

type LoginParams = { next?: string | string[]; error?: string | string[]; mode?: string | string[] };

export async function generateMetadata({ searchParams }: { searchParams: Promise<LoginParams> }): Promise<Metadata> {
  const params = await searchParams;
  const error = (Array.isArray(params.error) ? params.error[0] : params.error) ?? null;
  const titles = { create: "Create account", identifier: "Sign in", forgot: "Reset password", confirm: "Confirm email" };
  return { title: `${titles[initialSignInStep(params.mode, error)]} | CeCortex` };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<LoginParams>;
}) {
  const params = await searchParams;
  const next = safeNextPath(Array.isArray(params.next) ? params.next[0] : params.next);
  const errorCode = (Array.isArray(params.error) ? params.error[0] : params.error) ?? null;
  const step = initialSignInStep(params.mode, errorCode);

  if (!getSupabasePublicConfig()) {
    return (
      <AuthShell aside={<Link className="auth-link" href="/">Home</Link>}>
        <div className="auth-panel">
          <p className="auth-tag">Sign in</p>
          <h1 className="auth-title">
            <span className="auth-serif">Sign-in is unavailable.</span>
          </h1>
          <p className="auth-lede">
            Please try again later or email <a href={`mailto:${CONTACT}`}>{CONTACT}</a> for help.
          </p>
        </div>
      </AuthShell>
    );
  }

  // A password change can require fresh verification while the regular session is still valid.
  if (step !== "forgot" && await getSessionUser()) redirect(next);

  return (
    <AuthShell aside={<Link className="auth-link" href="/">Home</Link>}>
      <SignInPanel key={step} initialStep={step} providers={enabledAuthProviders()} next={next} errorCode={errorCode} />
    </AuthShell>
  );
}
