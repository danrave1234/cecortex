import type { Metadata } from "next";
import Link from "next/link";
import "../../components/admin/admin.css";
import { CreateAccountForm, PlanForm, TrialForm } from "../../components/admin/AdminForms";
import { requireAdmin } from "../../lib/admin/access";
import { ASSISTANT_PLAN_LIMITS, loadAdminOverview } from "../../lib/admin/data";

export const metadata: Metadata = { title: "Admin | CeCortex", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const usd = (value: number) =>
  value === 0 ? "$0" : value < 0.01 ? "<$0.01" : `$${value.toFixed(value < 10 ? 2 : 0)}`;
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Never";
const minutes = (seconds: number) => `${Math.round(seconds / 6) / 10} min`;

export default async function AdminPage() {
  const admin = await requireAdmin();
  const data = await loadAdminOverview();
  const trialDefault = ASSISTANT_PLAN_LIMITS.starter.modelReplies ?? 0;

  return (
    <div className="adm-page">
      <header className="adm-nav">
        <Link className="adm-logo" href="/">
          <img src="/brand/cecortex-logo.svg" alt="" width={28} height={28} />
          <span><b>CE</b>CORTEX</span>
        </Link>
        <nav>
          <Link href="/admin">Overview</Link>
          <Link href="/admin/voices">Voice lab</Link>
          <Link href="/app" className="adm-switch">Switch to the app</Link>
        </nav>
      </header>

      <main className="adm-main">
        <p className="adm-tag">Admin</p>
        <h1 className="adm-title">
          <span className="adm-serif">Good day.</span> Here is CeCortex.
        </h1>
        <p className="adm-lede">Signed in as {admin.email}.</p>

        {data.error ? <p className="adm-msg adm-msg-error">{data.error}</p> : null}
        {data.partial ? <p className="adm-msg">Showing the most recent 5,000 rows; older usage is not counted here.</p> : null}

        <section className="adm-stats" aria-label="Totals">
          <div><span>Workspaces</span><strong>{data.totals.workspaces}</strong></div>
          <div><span>Accounts</span><strong>{data.totals.users}</strong></div>
          <div><span>Trials used up</span><strong>{data.totals.trialsLocked}</strong></div>
          <div><span>Model replies today</span><strong>{data.totals.repliesToday}</strong></div>
          <div>
            <span>Provider cost this month</span>
            <strong>{usd(data.totals.costThisMonthUsd)}</strong>
            {data.totals.costByProvider.length > 0 ? (
              <ul className="adm-providers">
                {data.totals.costByProvider.map((p) => (
                  <li key={p.provider}>
                    <b>{p.provider}</b> {usd(p.usd)} <small>{p.uses.join(", ")}</small>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>

        <section className="adm-section">
          <h2>Workspaces</h2>
          <p className="adm-note">
            The free trial allows {trialDefault} model replies and {minutes(ASSISTANT_PLAN_LIMITS.starter.serverListeningSeconds ?? 0)} of
            server listening in total, speaks with ElevenLabs for its first{" "}
            {(ASSISTANT_PLAN_LIMITS.starter.paidVoiceCharacters ?? 0).toLocaleString("en-US")} characters, then shows the paywall. Paid plans have daily limits instead. Costs are estimates
            from provider prices.
          </p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Workspace</th>
                  <th>Owner</th>
                  <th>Plan</th>
                  <th>Replies used</th>
                  <th>Listening</th>
                  <th>Status</th>
                  <th>Cost (month / all)</th>
                  <th>Last active</th>
                  <th>Trial replies</th>
                </tr>
              </thead>
              <tbody>
                {data.workspaces.length === 0 ? (
                  <tr><td colSpan={9} className="adm-empty">No workspaces yet.</td></tr>
                ) : (
                  data.workspaces.map((w) => (
                    <tr key={w.tenantId}>
                      <td>
                        <strong>{w.name}</strong>
                        <small>{w.slug} · {w.members} {w.members === 1 ? "member" : "members"}</small>
                      </td>
                      <td>{w.ownerEmail ?? "—"}</td>
                      <td><PlanForm tenantId={w.tenantId} plan={w.plan} /></td>
                      <td className="adm-num">
                        {w.used.modelReplies}
                        {w.limits.modelReplies !== null ? ` / ${w.limits.modelReplies}` : ""}
                        <small>{w.limits.period === "trial" ? "trial total" : "today"}</small>
                      </td>
                      <td className="adm-num">
                        {minutes(w.used.serverListeningSeconds)}
                        {w.limits.serverListeningSeconds !== null ? ` / ${minutes(w.limits.serverListeningSeconds)}` : ""}
                      </td>
                      <td>
                        <span className="adm-status" data-state={w.allowance.locked ? "locked" : w.allowance.limited.length ? "limited" : "ok"}>
                          {w.allowance.locked ? "Paywall" : w.allowance.limited.length ? "Limit reached" : "Active"}
                        </span>
                      </td>
                      <td className="adm-num">{usd(w.costThisMonthUsd)} / {usd(w.costAllTimeUsd)}</td>
                      <td>{when(w.lastActiveAt)}</td>
                      <td>
                        {w.plan === "starter" ? (
                          <TrialForm tenantId={w.tenantId} replies={w.trialReplies} defaultReplies={trialDefault} />
                        ) : (
                          <small>Paid plan</small>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="adm-section adm-split">
          <div>
            <h2>Accounts</h2>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr><th>Email</th><th>Sign-in</th><th>Workspace</th><th>Created</th><th>Last sign-in</th></tr>
                </thead>
                <tbody>
                  {data.users.length === 0 ? (
                    <tr><td colSpan={5} className="adm-empty">No accounts yet.</td></tr>
                  ) : (
                    data.users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <strong>{u.email}</strong>
                          <small>{u.username ? `@${u.username}` : ""}{u.confirmed ? "" : " · not confirmed"}</small>
                        </td>
                        <td>{u.provider}</td>
                        <td>{u.workspace ?? <small>Not set up</small>}</td>
                        <td>{when(u.createdAt)}</td>
                        <td>{when(u.lastSignInAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <div className="adm-card">
            <h2>Create an account</h2>
            <p className="adm-note">
              Makes a confirmed email-and-password account. Give the person the password; they name their workspace on
              first sign-in and start on the free trial.
            </p>
            <CreateAccountForm />
          </div>
        </section>
      </main>
    </div>
  );
}
