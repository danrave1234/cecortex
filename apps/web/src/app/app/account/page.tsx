import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../../components/auth/AuthShell";
import { getAccountProfile } from "../../../lib/accountProfile";
import { AccountForms } from "./AccountForms";
import "./account.css";

export const metadata: Metadata = { title: "Your account | CeCortex", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const profile = await getAccountProfile();
  if (!profile) redirect("/login?next=/app/account");

  return (
    <AuthShell aside={<Link className="auth-link" href="/app">Back to Cece</Link>}>
      <AccountForms key={profile.id} profile={profile} />
    </AuthShell>
  );
}
