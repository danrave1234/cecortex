"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { connectInSystemBrowser, isNativeApp } from "../lib/nativeShell";

interface AutoActions {
  sendEmail: boolean;
  addEvent: boolean;
  saveDraft: boolean;
}

const AUTO_CHOICES: Array<{ key: keyof AutoActions; label: string; ask: string; auto: string }> = [
  { key: "sendEmail", label: "Sending emails", ask: "Ask me", auto: "Send with 10s undo" },
  { key: "addEvent", label: "Adding calendar events", ask: "Ask me", auto: "Add with 10s undo" },
  { key: "saveDraft", label: "Saving email drafts to Gmail", ask: "Ask me", auto: "Save right away" },
];

/**
 * What the person lets Cece do without pressing a button, for when they are away from the
 * screen. Each still shows its card, and the timed ones can be stopped with Undo or "stop".
 */
function AutoActionsSettings({ tenantSlug, assistantName, enabled }: { tenantSlug: string; assistantName: string; enabled: boolean }) {
  const [value, setValue] = useState<AutoActions | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/connections/settings?tenantId=${encodeURIComponent(tenantSlug)}`, { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ autoActions: AutoActions }>) : null))
      .then((data) => {
        if (!cancelled && data) setValue(data.autoActions);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tenantSlug]);

  const choose = async (key: keyof AutoActions, on: boolean) => {
    if (!value) return;
    const previous = value;
    setValue({ ...value, [key]: on });
    setError(null);
    try {
      const res = await fetch("/api/connections/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug, autoActions: { [key]: on } }),
      });
      if (!res.ok) throw new Error();
      setValue(((await res.json()) as { autoActions: AutoActions }).autoActions);
    } catch {
      setValue(previous);
      setError("That could not be saved. Try again.");
    }
  };

  return (
    <div className="drawer-group connection-row">
      <div className="connection-head">
        <strong>When {assistantName} acts</strong>
      </div>
      <p className="memory-drawer-note">
        For when you are away from the screen. Every action still shows its card. {assistantName} always asks first when
        an email, post or page she read suggested it, or when an address did not come from you. At most 25 emails a
        day.
      </p>
      {!enabled ? <span className="note-when">Connect Google first.</span> : null}
      {AUTO_CHOICES.map((choice) => (
        <div key={choice.key} className="auto-choice">
          <span className="note-when">{choice.label}</span>
          <div className="segmented">
            {([false, true] as const).map((on) => (
              <button
                key={String(on)}
                type="button"
                disabled={!enabled || !value}
                data-active={(value?.[choice.key] ?? false) === on}
                onClick={() => void choose(choice.key, on)}
              >
                {on ? choice.auto : choice.ask}
              </button>
            ))}
          </div>
        </div>
      ))}
      {error ? <span className="drawer-error">{error}</span> : null}
    </div>
  );
}

export interface ConnectionsState {
  google: {
    /** False until the server has everything Google needs; `missing` says what. */
    available: boolean;
    missing: string[];
    status: { connected: boolean; email: string | null; status: "active" | "expired" | null; complete: boolean } | null;
  };
  facebook?: {
    available: boolean;
    missing: string[];
    status: {
      connected: boolean;
      name: string | null;
      status: "active" | "expired" | null;
      pages: Array<{ id: string; name: string }>;
      complete: boolean;
    } | null;
  };
}

/**
 * The accounts a person has connected for Cece to use. Google is first: Calendar and Gmail.
 * Connecting goes through Google's own consent screen; disconnecting also revokes Cece's access
 * at Google.
 */
export function ConnectionsPanel({
  tenantSlug,
  assistantName,
  state,
  isAdmin,
  onChanged,
}: {
  tenantSlug: string;
  assistantName: string;
  state: ConnectionsState | null;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<"google" | "facebook" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const google = state?.google;
  const status = google?.status;
  const facebook = state?.facebook;
  const fb = facebook?.status;

  // In the phone app the sign-in opens in the system browser, because Google and Facebook refuse app web views.
  const connectFromApp = (event: MouseEvent<HTMLAnchorElement>, provider: "google" | "facebook") => {
    if (!isNativeApp()) return;
    event.preventDefault();
    const href = event.currentTarget.href;
    setError(null);
    setBusy(provider);
    void connectInSystemBrowser(provider, tenantSlug)
      .then((handled) => {
        if (!handled) window.location.assign(href);
      })
      .catch(() => setError("The sign-in could not be opened. Try again."))
      .finally(() => setBusy(null));
  };

  const disconnect = async (provider: "google" | "facebook") => {
    setBusy(provider);
    setError(null);
    try {
      const res = await fetch(`/api/connections/${provider}/disconnect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug }),
      });
      if (!res.ok) throw new Error("It could not be disconnected. Try again.");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "It could not be disconnected.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <p className="memory-drawer-note">
        Connect your accounts so {assistantName} can check your schedule and email when you ask. She only reads
        them; anything she would add waits for you to press a button on its card.
      </p>

      {!state ? <p className="memory-drawer-note">Loading…</p> : null}

      {google ? (
        <div className="drawer-group connection-row">
          <div className="connection-head">
            <strong>Google</strong>
            <span className="memory-cat-tag">
              {!google.available
                ? "Coming soon"
                : status?.connected
                  ? status.status === "expired"
                    ? "Needs reconnecting"
                    : "Connected"
                  : "Not connected"}
            </span>
          </div>
          <p className="memory-drawer-note">
            Calendar: see your events and add the ones you approve. Gmail: search and read your email, and save
            drafts. Nothing is ever sent.
          </p>
          {status?.connected && status.email ? <span className="note-when">Signed in as {status.email}</span> : null}
          {status?.connected && !status.complete && status.status === "active" ? (
            <span className="drawer-error">
              Some permissions are missing (sending email is new). Connect again and tick every box.
            </span>
          ) : null}
          {!google.available ? (
            isAdmin ? (
              <span className="note-when">Server setup needed: {google.missing.join(", ")}.</span>
            ) : null
          ) : (
            <div className="drawer-row-actions">
              {status?.connected ? (
                <button type="button" className="drawer-test-btn" disabled={busy !== null} onClick={() => void disconnect("google")}>
                  {busy === "google" ? "Disconnecting…" : "Disconnect"}
                </button>
              ) : null}
              {!status?.connected || status.status === "expired" || !status.complete ? (
                <a
                  className="drawer-primary-btn draft-open"
                  href={`/api/connections/google/start?tenantId=${encodeURIComponent(tenantSlug)}`}
                  onClick={(e) => connectFromApp(e, "google")}
                >
                  {status?.connected ? "Connect again" : "Connect Google"}
                </a>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {facebook ? (
        <div className="drawer-group connection-row">
          <div className="connection-head">
            <strong>Facebook Page</strong>
            <span className="memory-cat-tag">
              {!facebook.available
                ? "Coming soon"
                : fb?.connected
                  ? fb.status === "expired"
                    ? "Needs reconnecting"
                    : "Connected"
                  : "Not connected"}
            </span>
          </div>
          <p className="memory-drawer-note">
            Your Page&apos;s posts, their reactions, comments, shares and views, so {assistantName} can tell you how a post did
            and why. She only reads; she never posts or replies.
          </p>
          {fb?.connected ? (
            <span className="note-when">
              {fb.pages.length > 0 ? `Pages: ${fb.pages.map((p) => p.name).join(", ")}` : "No Page was shared. Connect again and choose your Page."}
            </span>
          ) : null}
          {fb?.connected && !fb.complete && fb.status === "active" ? (
            <span className="drawer-error">Some permissions were not allowed. Connect again and allow them all.</span>
          ) : null}
          {!facebook.available ? (
            isAdmin ? <span className="note-when">Server setup needed: {facebook.missing.join(", ")}.</span> : null
          ) : (
            <div className="drawer-row-actions">
              {fb?.connected ? (
                <button type="button" className="drawer-test-btn" disabled={busy !== null} onClick={() => void disconnect("facebook")}>
                  {busy === "facebook" ? "Disconnecting…" : "Disconnect"}
                </button>
              ) : null}
              {!fb?.connected || fb.status === "expired" || !fb.complete || fb.pages.length === 0 ? (
                <a
                  className="drawer-primary-btn draft-open"
                  href={`/api/connections/facebook/start?tenantId=${encodeURIComponent(tenantSlug)}`}
                  onClick={(e) => connectFromApp(e, "facebook")}
                >
                  {fb?.connected ? "Connect again" : "Connect Facebook Page"}
                </a>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
      {error ? <span className="drawer-error">{error}</span> : null}

      <AutoActionsSettings
        tenantSlug={tenantSlug}
        assistantName={assistantName}
        enabled={Boolean(status?.connected && status.status === "active")}
      />
    </>
  );
}
