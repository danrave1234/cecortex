import Link from "next/link";
import { AuthShell } from "./AuthShell";

import { CONTACT, requestCredits, TOP_UPS } from "../../lib/creditTopUps";

export interface CreditSummary {
  workspaceName: string;
  assistantName: string;
  /** Credits left; zero or slightly below once used up. */
  balance: number;
}

/** Shown in place of the app once a workspace's credits are used up. */
export function Paywall({ summary, email, isAdmin = false }: { summary: CreditSummary; email: string; isAdmin?: boolean }) {
  return (
    <AuthShell
      aside={
        <div className="auth-aside">
          {isAdmin ? <Link className="auth-link" href="/admin">Admin</Link> : null}
          <Link className="auth-link" href="/app/account">Account</Link>
          <form action="/auth/signout" method="post">
            <button type="submit" className="auth-link">Sign out</button>
          </form>
        </div>
      }
    >
      <div className="auth-panel auth-wide auth-paywall">
        <p className="auth-tag">Out of credits</p>
        <h1 className="auth-title">
          <span className="auth-serif">Time to top up.</span>
          <span className="auth-fade">{summary.assistantName} is ready when you are.</span>
        </h1>
        <p className="auth-lede">
          {summary.workspaceName} has used its credits. Your workspace, its notes and settings are kept. Add credits to
          pick up where you left off: you pay only for what you use, and one credit is one peso of usage.
        </p>

        <div className="auth-plans">
          {TOP_UPS.map((amount, index) => (
            <article key={amount} className="auth-plan">
              <h2>₱{amount.toLocaleString("en-PH")}</h2>
              <p className="auth-plan-price">
                {amount.toLocaleString("en-PH")}
                <small> credits</small>
              </p>
              <a className={`auth-pill${index === 1 ? " auth-primary" : ""}`} href={requestCredits(amount, { workspace: summary.workspaceName, email })}>
                Request ₱{amount.toLocaleString("en-PH")}
              </a>
            </article>
          ))}
        </div>

        <p className="auth-fine auth-who">
          Signed in as {email}. For a different amount, email <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
        </p>
      </div>
    </AuthShell>
  );
}
