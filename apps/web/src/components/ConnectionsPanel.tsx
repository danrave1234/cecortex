"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { inboxGuidance } from "../lib/workspaceGuidance";
import { connectInSystemBrowser, isNativeApp } from "../lib/nativeShell";

import type { AutoActions } from "../lib/autoActions";

const PRESETS = [
  { label: "Review first", settings: { sendEmail: false, addEvent: false, saveDraft: false } },
  { label: "Brave mode", settings: { sendEmail: false, addEvent: true, saveDraft: true } },
];

const AUTO_CHOICES: Array<{ key: keyof AutoActions; label: string; ask: string; auto: string }> = [
  { key: "sendEmail", label: "Sending emails", ask: "Ask me", auto: "Send with 10s undo" },
  { key: "addEvent", label: "Adding calendar events", ask: "Ask me", auto: "Add with 10s undo" },
  { key: "saveDraft", label: "Saving email drafts to Gmail", ask: "Ask me", auto: "Save right away" },
];

/**
 * What the person lets Cece do without pressing a button, for when they are away from the
 * screen. Each still shows its card, and the timed ones can be stopped with Undo or "stop".
 */
function AutoActionsSettings({
  tenantSlug,
  assistantName,
  enabled,
}: {
  tenantSlug: string;
  assistantName: string;
  enabled: boolean;
}) {
  const [value, setValue] = useState<AutoActions | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const active = PRESETS.find(({ settings }) => value && AUTO_CHOICES.every(({ key }) => value[key] === settings[key]));

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void fetch(`/api/connections/settings?tenantId=${encodeURIComponent(tenantSlug)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!controller.signal.aborted) setValue(data.autoActions);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load your settings.");
      });
    return () => controller.abort();
  }, [tenantSlug, retry]);

  const choose = async (changes: Partial<AutoActions>) => {
    if (!value || pending.current) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/connections/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug, autoActions: changes }),
      });
      if (!res.ok) throw new Error();
      setValue((await res.json()).autoActions);
    } catch {
      setError("That could not be saved. Check your settings before trying again.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="drawer-group connection-row" aria-busy={saving}>
      <div className="connection-head">
        <strong>When {assistantName} acts</strong>
        <span className="note-when" role="status">
          {saving ? "Saving…" : value ? (active?.label ?? "Custom") : error ? "Unavailable" : "Loading…"}
        </span>
      </div>
      <p className="memory-drawer-note">
        These Google settings apply across your workspaces. Brave mode saves requested drafts immediately and adds
        events without guests after 10 seconds. It leaves sending email up to you.
      </p>
      <div className="segmented" role="group" aria-label="Google action presets">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            disabled={!value || saving || (!enabled && preset.settings.addEvent)}
            data-active={active === preset}
            aria-pressed={active === preset}
            onClick={() => void choose(preset.settings)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      {error ? (
        <span role="alert" className="drawer-error">
          {error}
        </span>
      ) : null}
      {error && !value ? (
        <button type="button" className="drawer-test-btn" onClick={() => setRetry((n) => n + 1)}>
          Retry
        </button>
      ) : null}
      {!enabled ? <span className="note-when">Connect Google to enable automation.</span> : null}
      <p className="memory-drawer-note">
        Say “stop” or tap Undo during a countdown. Guest events and actions based on connected content need review.
        Automatic sends require a direct request with the address, up to 25 per day.
      </p>
      {AUTO_CHOICES.map((choice) => (
        <div key={choice.key} className="auto-choice">
          <span className="note-when">{choice.label}</span>
          <div className="segmented" role="group" aria-label={choice.label}>
            {([false, true] as const).map((on) => (
              <button
                key={String(on)}
                type="button"
                disabled={!value || saving || (on && !enabled)}
                aria-pressed={value?.[choice.key] === on}
                data-active={value?.[choice.key] === on}
                onClick={() => void choose({ [choice.key]: on })}
              >
                {on ? choice.auto : choice.ask}
              </button>
            ))}
          </div>
        </div>
      ))}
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
    messengerEnabled: boolean;
    missing: string[];
    status: {
      connected: boolean;
      name: string | null;
      status: "active" | "expired" | null;
      messengerAvailable: boolean;
      pages: Array<{ id: string; name: string; messengerAvailable: boolean }>;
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
    void connectInSystemBrowser(provider, tenantSlug, new URL(href).searchParams.get("messenger") === "1")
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
        Choose which accounts {assistantName} can use in this workspace. You can disconnect them here.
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
            {assistantName} can read your calendar and Gmail, prepare drafts, send emails and add events. You review
            actions by default. Choose any exceptions below.
          </p>
          {status?.connected && status.email ? <span className="note-when">Signed in as {status.email}</span> : null}
          {status?.connected && !status.complete && status.status === "active" ? (
            <span className="drawer-error">
              Some actions are unavailable. Connect again to grant the permissions you need.
            </span>
          ) : null}
          {!google.available ? (
            isAdmin ? (
              <span className="note-when">Server setup needed: {google.missing.join(", ")}.</span>
            ) : null
          ) : (
            <div className="drawer-row-actions">
              {status?.connected ? (
                <button
                  type="button"
                  className="drawer-test-btn"
                  disabled={busy !== null}
                  onClick={() => void disconnect("google")}
                >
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
            Ask {assistantName} about recent posts, reactions, comments, shares and views. She can draft a reply for you
            to post.
          </p>
          {fb?.connected ? (
            <span className="note-when">
              {fb.pages.length > 0
                ? `Pages: ${fb.pages.map((p) => p.name).join(", ")}`
                : "No Page was shared. Connect again and choose your Page."}
            </span>
          ) : null}
          {fb?.connected && !fb.complete && fb.status === "active" ? (
            <span className="drawer-error">Some Page permissions are missing. Reconnect to review access.</span>
          ) : null}
          {!facebook.available ? (
            isAdmin ? (
              <span className="note-when">Server setup needed: {facebook.missing.join(", ")}.</span>
            ) : null
          ) : (
            <div className="drawer-row-actions">
              {fb?.connected ? (
                <button
                  type="button"
                  className="drawer-test-btn"
                  disabled={busy !== null}
                  onClick={() => void disconnect("facebook")}
                >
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
      {facebook?.available && (
        <div className="drawer-group connection-row">
          <div className="connection-head">
            <strong>Messenger</strong>
            <span className="memory-cat-tag">
              {fb?.messengerAvailable && fb.status === "active"
                ? "Read only"
                : facebook.messengerEnabled
                  ? "Optional"
                  : "Unavailable"}
            </span>
          </div>
          <p className="memory-drawer-note">
            {inboxGuidance(facebook.messengerEnabled, Boolean(fb?.messengerAvailable && fb.status === "active"))}{" "}
            {assistantName} can’t send Messenger messages or open personal chats.
          </p>
          {fb?.messengerAvailable && fb.status === "active" && (
            <span className="note-when">
              Connected inboxes ·{" "}
              {fb.pages
                .filter((page) => page.messengerAvailable)
                .map((page) => page.name)
                .join(", ")}
            </span>
          )}
          {facebook.messengerEnabled && (
            <>
              <span className="note-when">
                Meta asks for Page messaging and management permissions to read the inbox.
              </span>
              <a
                className="drawer-test-btn draft-open"
                href={`/api/connections/facebook/start?tenantId=${encodeURIComponent(tenantSlug)}&messenger=1`}
                onClick={(e) => connectFromApp(e, "facebook")}
              >
                {fb?.messengerAvailable ? "Review Messenger access" : "Connect Page inbox"}
              </a>
            </>
          )}
        </div>
      )}
      {error ? <span className="drawer-error">{error}</span> : null}

      <AutoActionsSettings
        key={tenantSlug}
        tenantSlug={tenantSlug}
        assistantName={assistantName}
        enabled={Boolean(status?.connected && status.status === "active")}
      />
    </>
  );
}
