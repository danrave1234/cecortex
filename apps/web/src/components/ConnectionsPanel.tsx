"use client";

import { useState } from "react";

export interface ConnectionsState {
  google: {
    /** False until the server has everything Google needs; `missing` says what. */
    available: boolean;
    missing: string[];
    status: { connected: boolean; email: string | null; status: "active" | "expired" | null; complete: boolean } | null;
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const google = state?.google;
  const status = google?.status;

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/connections/google/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug }),
      });
      if (!res.ok) throw new Error("Google could not be disconnected. Try again.");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google could not be disconnected.");
    } finally {
      setBusy(false);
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
            <span className="drawer-error">Some permissions were not allowed. Connect again and tick every box.</span>
          ) : null}
          {!google.available ? (
            isAdmin ? (
              <span className="note-when">Server setup needed: {google.missing.join(", ")}.</span>
            ) : null
          ) : (
            <div className="drawer-row-actions">
              {status?.connected ? (
                <button type="button" className="drawer-test-btn" disabled={busy} onClick={() => void disconnect()}>
                  {busy ? "Disconnecting…" : "Disconnect"}
                </button>
              ) : null}
              {!status?.connected || status.status === "expired" || !status.complete ? (
                <a
                  className="drawer-primary-btn draft-open"
                  href={`/api/connections/google/start?tenantId=${encodeURIComponent(tenantSlug)}`}
                >
                  {status?.connected ? "Connect again" : "Connect Google"}
                </a>
              ) : null}
            </div>
          )}
          {error ? <span className="drawer-error">{error}</span> : null}
        </div>
      ) : null}

      <div className="drawer-group connection-row" aria-disabled="true">
        <div className="connection-head">
          <strong>Facebook Page</strong>
          <span className="memory-cat-tag">Next</span>
        </div>
        <p className="memory-drawer-note">Your Page&apos;s posts, comments and messages.</p>
      </div>
    </>
  );
}
