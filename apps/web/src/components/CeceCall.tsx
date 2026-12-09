"use client";

import type { UserDeliveryPreferences } from "@cecortex/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  callAction,
  callsPlugin,
  readCallsOverview,
  registerThisPhone,
  ringFailureText,
  ringMeNow,
  type CallsOverview,
  type NativeCallStatus,
} from "../lib/calls/client";
import { isNativeApp, nativePlatform, onNativeBack, type PluginListener } from "../lib/nativeShell";
import { PhoneDeclineIcon, PhoneRingIcon } from "./icons";
import "./CeceCall.css";

/** Set to "off" when the user chose not to have this phone ring. */
const THIS_PHONE_KEY = "cecortex:calls:this-phone";

function phoneRingsHere(): boolean {
  try {
    return window.localStorage.getItem(THIS_PHONE_KEY) !== "off";
  } catch {
    return true;
  }
}

export interface ActiveCall {
  id: string;
  startedAt: number;
}

/**
 * Calls from Cece, on the page's side. In the phone app it registers the phone so she can ring
 * it, and when the user answers (from the lock screen, a notification, or while the app is
 * open) it starts the conversation with her opening line. The conversation itself is the
 * console's usual one; the call ends when the user hangs up or the conversation ends.
 */
export function useCeceCalls(input: {
  tenantSlug: string;
  inConversation: boolean;
  beginConversation: (opener: string) => void;
  endConversation: () => void;
  onNotice: (text: string) => void;
}) {
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const activeRef = useRef<ActiveCall | null>(null);
  activeRef.current = activeCall;
  const inputRef = useRef(input);
  inputRef.current = input;

  const answer = useCallback(async (callId: string, tenant?: string) => {
    const { tenantSlug, beginConversation, onNotice } = inputRef.current;
    if (tenant && tenant !== tenantSlug) return;
    if (activeRef.current?.id === callId) return;
    const call = await callAction(tenantSlug, callId, "answer").catch(() => null);
    if (!call) {
      onNotice("That call has already ended.");
      void callsPlugin()?.callEnded({ callId });
      return;
    }
    const started = { id: callId, startedAt: Date.now() };
    activeRef.current = started;
    setActiveCall(started);
    void callsPlugin()?.callStarted({ callId });
    beginConversation(call.opener);
  }, []);

  const hangUp = useCallback(() => {
    const call = activeRef.current;
    if (!call) return;
    activeRef.current = null;
    setActiveCall(null);
    inputRef.current.endConversation();
    void callAction(inputRef.current.tenantSlug, call.id, "end").catch(() => null);
    void callsPlugin()?.callEnded({ callId: call.id });
  }, []);

  // The conversation ended on its own (she said goodbye, or a long silence): the call ends with it.
  useEffect(() => {
    const call = activeRef.current;
    if (call && !input.inConversation && Date.now() - call.startedAt > 2000) hangUp();
  }, [input.inConversation, hangUp]);

  // In the app: ring this phone, and pick up calls answered before or after the page loaded.
  useEffect(() => {
    const plugin = callsPlugin();
    if (!plugin) return;
    let cancelled = false;
    const listeners: PluginListener[] = [];
    const register = async () => {
      if (!phoneRingsHere()) return;
      const status = await plugin.getStatus().catch(() => null);
      if (status && status.notifications === "granted") await registerThisPhone(inputRef.current.tenantSlug, status).catch(() => false);
    };
    void (async () => {
      await register();
      const pending = await plugin.takeAnsweredCall().catch(() => ({}) as Partial<{ callId: string; tenant: string }>);
      if (!cancelled && pending.callId) void answer(pending.callId, pending.tenant);
      for (const event of ["callAnswered", "hangUp", "tokenChanged"] as const) {
        const listener = await plugin.addListener(event, (data) => {
          if (event === "tokenChanged") void register();
          // "End" on the phone's ongoing-call notification.
          else if (event === "hangUp") hangUp();
          else if (typeof data.callId === "string") {
            void answer(data.callId, typeof data.tenant === "string" ? data.tenant : undefined);
          }
        });
        if (cancelled) void listener.remove();
        else listeners.push(listener);
      }
    })();
    return () => {
      cancelled = true;
      for (const l of listeners) void l.remove();
    };
  }, [answer, hangUp, input.tenantSlug]);

  // Back does not drop a call by accident; the red button ends it.
  useEffect(() => (activeCall ? onNativeBack(() => true) : undefined), [activeCall]);

  return { activeCall, hangUp };
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** The bar shown while a call is on: who, how long, and the button that hangs up. */
export function CallBar({ call, assistantName, onHangUp }: { call: ActiveCall; assistantName: string; onHangUp: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="call-bar" role="status" aria-live="polite">
      <span className="call-bar-dot" aria-hidden="true" />
      <span className="call-bar-who">On a call with {assistantName}</span>
      <span className="call-bar-time">{formatElapsed(now - call.startedAt)}</span>
      <button type="button" className="call-bar-end" onClick={onHangUp} aria-label={`Hang up on ${assistantName}`}>
        <PhoneDeclineIcon size={16} />
        <span>End</span>
      </button>
    </div>
  );
}

type CallPrefs = Pick<
  UserDeliveryPreferences,
  "proactiveCallsEnabled" | "quietHoursEnabled" | "quietHoursStart" | "quietHoursEnd" | "callMinUrgency"
>;

/**
 * The phone button in the message bar. It opens a small panel: in the app, whether this phone
 * can ring and "Call me now"; in a desktop browser, how calls reach the phone, "Call me now" when
 * a phone is set up, and "Talk here" to talk in this browser instead.
 */
export function CallsControl({
  tenantSlug,
  assistantName,
  preferences,
  isAdmin,
  onTalkHere,
}: {
  tenantSlug: string;
  assistantName: string;
  preferences: CallPrefs;
  isAdmin: boolean;
  onTalkHere: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [overview, setOverview] = useState<CallsOverview | null>(null);
  const [native, setNative] = useState<NativeCallStatus | null>(null);
  const [ringsHere, setRingsHere] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const inApp = isNativeApp();

  const refresh = useCallback(async () => {
    const plugin = callsPlugin();
    const status = plugin ? await plugin.getStatus().catch(() => null) : null;
    setNative(status);
    setRingsHere(phoneRingsHere());
    if (status && status.notifications === "granted" && phoneRingsHere()) {
      await registerThisPhone(tenantSlug, status).catch(() => false);
    }
    setOverview(await readCallsOverview(tenantSlug).catch(() => null));
  }, [tenantSlug]);

  useEffect(() => {
    if (!open) return;
    setNote(null);
    void refresh();
    return onNativeBack(() => {
      setOpen(false);
      return true;
    });
  }, [open, refresh]);

  const allowNotifications = async () => {
    const plugin = callsPlugin();
    if (!plugin) return;
    const result = await plugin.requestNotifications().catch(() => null);
    if (result?.notifications === "denied") setNote("Notifications are off for CeCortex. Turn them on in the phone's settings.");
    await refresh();
  };

  const setThisPhone = async (on: boolean) => {
    try {
      window.localStorage.setItem(THIS_PHONE_KEY, on ? "on" : "off");
    } catch {
      // Without storage the choice lasts until the app restarts.
    }
    setRingsHere(on);
    if (!on && native?.token) {
      await fetch("/api/calls/devices", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug, token: native.token }),
      }).catch(() => null);
    }
    await refresh();
  };

  const callMe = async () => {
    setBusy(true);
    setNote(null);
    try {
      const result = await ringMeNow(tenantSlug);
      setNote(
        result.rang
          ? inApp
            ? `Ringing. Lock the phone or leave the app to see it ring like a call.`
            : `Ringing your phone${result.devicesRung > 1 ? "s" : ""}.`
          : ringFailureText(result.reason, assistantName),
      );
    } finally {
      setBusy(false);
    }
  };

  const pushReady = overview?.pushReady;
  const serverCanRing = Boolean(pushReady?.android || pushReady?.ios);
  const phones = overview?.devices.length ?? 0;
  const quiet = preferences.quietHoursEnabled ? ` outside quiet hours (${preferences.quietHoursStart.slice(0, 5)}–${preferences.quietHoursEnd.slice(0, 5)})` : "";

  return (
    <div className="calls-control">
      <button
        type="button"
        className="conv-ring-btn"
        aria-expanded={open}
        aria-label={`Calls from ${assistantName}`}
        title={`Calls from ${assistantName}`}
        onClick={() => setOpen((v) => !v)}
      >
        <PhoneRingIcon size={16} />
      </button>
      {open ? (
        <div className="calls-panel" role="dialog" aria-label={`Calls from ${assistantName}`}>
          <strong>Calls from {assistantName}</strong>
          <p className="memory-drawer-note">
            {preferences.proactiveCallsEnabled
              ? `${assistantName} rings your phone through the CeCortex app when something ${preferences.callMinUrgency === "important" ? "important" : "urgent"} comes in${quiet}. It is an app call, not a phone number.`
              : `Calls for urgent news are off in your preferences. You can still test a call.`}
          </p>

          {overview && !serverCanRing ? (
            <span className="drawer-error">
              {isAdmin
                ? "Server setup needed: FCM_SERVICE_ACCOUNT_JSON for Android, APNS_KEY_P8, APNS_KEY_ID and APNS_TEAM_ID for iPhone."
                : "Calls are not available yet."}
            </span>
          ) : null}

          {inApp ? (
            !native?.supported ? (
              <span className="note-when">Update the CeCortex app to get calls on this phone.</span>
            ) : !native.pushConfigured ? (
              <span className="note-when">This build of the app was made without push setup, so it cannot ring.</span>
            ) : (
              <>
                <label className="calls-row">
                  <input type="checkbox" checked={ringsHere} onChange={(e) => void setThisPhone(e.target.checked)} />
                  <span>Ring this phone</span>
                </label>
                {ringsHere && native.notifications !== "granted" ? (
                  <button type="button" className="drawer-test-btn" onClick={() => void allowNotifications()}>
                    Allow notifications, so calls can ring
                  </button>
                ) : null}
                {ringsHere && nativePlatform() === "android" && !native.fullScreen ? (
                  <button type="button" className="drawer-test-btn" onClick={() => void callsPlugin()?.openFullScreenSettings()}>
                    Let calls fill the screen when the phone is locked
                  </button>
                ) : null}
              </>
            )
          ) : (
            <span className="note-when">
              {phones > 0
                ? `${phones} phone${phones > 1 ? "s" : ""} can ring.`
                : "Install the CeCortex app on your phone and turn on calls there. This browser cannot ring."}
            </span>
          )}

          <div className="drawer-row-actions">
            {phones > 0 || (inApp && native?.supported) ? (
              <button type="button" className="drawer-primary-btn" disabled={busy || !serverCanRing} onClick={() => void callMe()}>
                {busy ? "Calling…" : "Call me now"}
              </button>
            ) : null}
            {!inApp ? (
              <button
                type="button"
                className="drawer-test-btn"
                onClick={() => {
                  setOpen(false);
                  onTalkHere();
                }}
              >
                Talk here instead
              </button>
            ) : null}
          </div>
          {note ? <span className="note-when">{note}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
