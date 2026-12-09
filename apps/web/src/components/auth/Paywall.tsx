import Link from "next/link";
import { AuthShell } from "./AuthShell";

const CONTACT = "mailto:danravekeh123@gmail.com";

/** Paid plans as the homepage prices them. Until billing exists, choosing one starts an email. */
const PLANS = [
  { name: "Solo", price: "$39", body: "One person, one business. Cece every day, with the premium voice.", subject: "CeCortex Solo" },
  { name: "Pro", price: "$99", body: "Heavier daily use and longer listening for a busy owner.", subject: "CeCortex Pro" },
  { name: "Team", price: "$299", body: "A workspace your team shares, with roles and permissions.", subject: "CeCortex Team" },
] as const;

export interface TrialSummary {
  workspaceName: string;
  assistantName: string;
  repliesUsed: number;
  listeningMinutesUsed: number;
}

/** Shown in place of the app once a workspace's free trial is used up. */
export function Paywall({ summary, email, isAdmin = false }: { summary: TrialSummary; email: string; isAdmin?: boolean }) {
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
        <p className="auth-tag">Trial complete</p>
        <h1 className="auth-title">
          <span className="auth-serif">That was the preview.</span>
          <span className="auth-fade">{summary.assistantName} is ready for more.</span>
        </h1>
        <p className="auth-lede">
          {summary.workspaceName} used {summary.repliesUsed} {summary.repliesUsed === 1 ? "reply" : "replies"}
          {summary.listeningMinutesUsed > 0 ? ` and ${summary.listeningMinutesUsed} min of listening` : ""} on the free
          trial. Your workspace, its notes and settings are kept. Choose a plan to pick up where you left off.
        </p>

        <div className="auth-plans">
          {PLANS.map((plan, index) => (
            <article key={plan.name} className="auth-plan">
              <h2>{plan.name}</h2>
              <p className="auth-plan-price">
                {plan.price}
                <small> /month</small>
              </p>
              <p>{plan.body}</p>
              <a
                className={`auth-pill${index === 1 ? " auth-primary" : ""}`}
                href={`${CONTACT}?subject=${encodeURIComponent(`${plan.subject} for ${summary.workspaceName}`)}`}
              >
                Choose {plan.name}
              </a>
            </article>
          ))}
        </div>

        <p className="auth-fine auth-who">
          Signed in as {email}. Online payment is coming; for now a plan is switched on by email.
        </p>
      </div>
    </AuthShell>
  );
}
