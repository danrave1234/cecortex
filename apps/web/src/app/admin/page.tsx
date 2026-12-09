import type { Metadata } from "next";
import Link from "next/link";
import "../../components/admin/admin.css";
import { AddCreditsForm, CreateAccountForm } from "../../components/admin/AdminForms";
import { requireAdmin } from "../../lib/admin/access";
import { LOW_BALANCE_SAVER_CREDITS } from "@cecortex/domain";
import { loadAdminOverview } from "../../lib/admin/data";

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
        {data.partial ? <p className="adm-msg">Showing the most recent 1,000 usage rows; older usage is not in these totals (credit balances are always complete).</p> : null}

        <section className="adm-stats" aria-label="Totals">
          <div><span>Workspaces</span><strong>{data.totals.workspaces}</strong></div>
          <div><span>Accounts</span><strong>{data.totals.users}</strong></div>
          <div><span>Out of credits</span><strong>{data.totals.outOfCredits}</strong></div>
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
            Prepaid credits: one credit is one peso of usage. Every workspace starts with 25; replies, the ElevenLabs
            voice and listening use them at provider cost (estimated) times the markup, and free voices use none. At
            zero the workspace shows the top-up screen. Add credits here once the owner has paid.
          </p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Workspace</th>
                  <th>Owner</th>
                  <th>Credits left</th>
                  <th>Replies (month)</th>
                  <th>Listening (month)</th>
                  <th>Status</th>
                  <th>Cost (month / all)</th>
                  <th>Last active</th>
                  <th>Add credits</th>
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
                      <td className="adm-num">
                        {Number.isNaN(w.credits.balance) ? "—" : `₱${w.credits.balance.toFixed(2)}`}
                        <small>
                          {Number.isNaN(w.credits.granted) ? "could not be read" : `of ${w.credits.granted.toLocaleString("en-PH")} granted`}
                        </small>
                      </td>
                      <td className="adm-num">{w.used.modelReplies}</td>
                      <td className="adm-num">{minutes(w.used.serverListeningSeconds)}</td>
                      <td>
                        <span
                          className="adm-status"
                          data-state={
                            Number.isNaN(w.credits.balance)
                              ? "limited"
                              : w.allowance.locked
                                ? "locked"
                                : w.credits.balance < LOW_BALANCE_SAVER_CREDITS
                                  ? "limited"
                                  : "ok"
                          }
                        >
                          {Number.isNaN(w.credits.balance)
                            ? "Unknown"
                            : w.allowance.locked
                              ? "Out of credits"
                              : w.credits.balance < LOW_BALANCE_SAVER_CREDITS
                                ? "Low"
                                : "Active"}
                        </span>
                      </td>
                      <td className="adm-num">{usd(w.costThisMonthUsd)} / {usd(w.costAllTimeUsd)}</td>
                      <td>{when(w.lastActiveAt)}</td>
                      <td><AddCreditsForm tenantId={w.tenantId} /></td>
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
              first sign-in and start with 25 free credits.
            </p>
            <CreateAccountForm />
          </div>
        </section>
      </main>
    </div>
  );
}
