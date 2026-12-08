import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../components/auth/AuthShell";
import { SignInPanel } from "../../components/auth/SignInPanel";
import { getSessionUser } from "../../lib/session";
import { enabledAuthProviders, getSupabasePublicConfig, safeNextPath } from "../../lib/supabase/config";

export const metadata: Metadata = { title: "Sign in | CeCortex" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; error?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(Array.isArray(params.next) ? params.next[0] : params.next);
  const errorCode = (Array.isArray(params.error) ? params.error[0] : params.error) ?? null;

  if (!getSupabasePublicConfig()) {
    return (
      <AuthShell aside={<Link className="auth-link" href="/demo">Open the demo</Link>}>
        <div className="auth-panel">
          <p className="auth-tag">Sign in</p>
          <h1 className="auth-title">
            <span className="auth-serif">Not set up yet.</span>
          </h1>
          <div className="auth-note">
            <strong>Sign-in needs a Supabase project.</strong>
            Set these for the web app, then restart it:
            <ul>
              <li><code>NEXT_PUBLIC_SUPABASE_URL</code></li>
              <li><code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code></li>
              <li><code>SUPABASE_SERVICE_ROLE_KEY</code></li>
            </ul>
          </div>
        </div>
      </AuthShell>
    );
  }

  if (await getSessionUser()) redirect(next);

  return (
    <AuthShell aside={<Link className="auth-link" href="/demo">Open the demo</Link>}>
      <SignInPanel providers={enabledAuthProviders()} next={next} errorCode={errorCode} />
    </AuthShell>
  );
}
