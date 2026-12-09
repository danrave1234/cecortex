import Link from "next/link";
import { AuthShell } from "./AuthShell";

const CONTACT = "danravekeh123@gmail.com";

/** Top-up amounts suggested in the email; any amount works. 1 credit = 1 peso of usage. */
const TOP_UPS = [100, 500, 1000] as const;

export interface CreditSummary {
  workspaceName: string;
  assistantName: string;
  /** Credits left; zero or slightly below once used up. */
  balance: number;
}

/** Shown in place of the app once a workspace's credits are used up. */
export function Paywall({ summary, email, isAdmin = false }: { summary: CreditSummary; email: string; isAdmin?: boolean }) {
  const mail = (amount: number) =>
    `mailto:${CONTACT}?subject=${encodeURIComponent(`Add ₱${amount} of CeCortex credits to ${summary.workspaceName}`)}&body=${encodeURIComponent(
      `Hi, please add ₱${amount} of credits to my workspace "${summary.workspaceName}" (account ${email}).`,
    )}`;
  return (
    <AuthShell
      aside={
        <div className="auth-aside">
          {isAdmin ? <Link className="auth-link" href="/admin">Admin</Link> : null}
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
              <a className={`auth-pill${index === 1 ? " auth-primary" : ""}`} href={mail(amount)}>
                Request ₱{amount.toLocaleString("en-PH")}
              </a>
            </article>
          ))}
        </div>

        <p className="auth-fine auth-who">
          Signed in as {email}. Online payment is coming; for now we send payment details by email and add the credits
          once paid.
        </p>
      </div>
    </AuthShell>
  );
}
