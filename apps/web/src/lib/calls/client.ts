import { nativePlugin, type PluginListener } from "../nativeShell";

/**
 * The page's side of calls from Cece. The phone app's CeceCalls plugin (apps/mobile) rings the
 * phone from a push, shows the incoming call and reports the answer here; the conversation
 * itself then runs in the page with Cece's usual listening, thinking and voice.
 */

export interface NativeCallStatus {
  /** The device can show incoming calls (an Android phone with a current app, or an iPhone). */
  supported: boolean;
  /** The app was built with push keys (google-services.json, or the iOS push entitlement). */
  pushConfigured: boolean;
  kind: "fcm" | "apns_voip";
  token?: string;
  apnsEnvironment?: "sandbox" | "production";
  notifications: "granted" | "denied" | "prompt";
  /** Android 14+: whether the call may fill the screen over the lock screen. */
  fullScreen: boolean;
  appVersion?: string;
  deviceName?: string;
}

export interface AnsweredCall {
  callId: string;
  tenant: string;
}

interface CeceCallsPlugin {
  getStatus(): Promise<NativeCallStatus>;
  requestNotifications(): Promise<{ notifications: NativeCallStatus["notifications"] }>;
  openFullScreenSettings(): Promise<void>;
  /** The call that was answered while the page was not running, once. */
  takeAnsweredCall(): Promise<Partial<AnsweredCall>>;
  /** The conversation began in the page: keep the microphone and the call alive in the background. */
  callStarted(options: { callId: string }): Promise<void>;
  callEnded(options: { callId: string }): Promise<void>;
  addListener(
    event: "callAnswered" | "hangUp" | "tokenChanged",
    handler: (data: Record<string, unknown>) => void,
  ): Promise<PluginListener>;
}

export function callsPlugin(): CeceCallsPlugin | null {
  return nativePlugin<CeceCallsPlugin>("CeceCalls");
}

export interface CallsOverview {
  pushReady: { android: boolean; ios: boolean };
  devices: Array<{ kind: "fcm" | "apns_voip"; deviceName: string | null; appVersion: string | null; lastSeenAt: string }>;
}

export async function readCallsOverview(tenantSlug: string): Promise<CallsOverview | null> {
  const res = await fetch(`/api/calls?tenantId=${encodeURIComponent(tenantSlug)}`, { cache: "no-store" });
  return res.ok ? ((await res.json()) as CallsOverview) : null;
}

const THIS_PHONE_KEY = "cecortex:calls:this-phone";
let ringsWithoutStorage: boolean | undefined;
let signingOut = false;
let deviceWrite = Promise.resolve(true);

export function phoneRingsHere(): boolean {
  // Storage may be readable even when writes fail (for example, at quota).
  if (ringsWithoutStorage !== undefined) return ringsWithoutStorage;
  try {
    return window.localStorage.getItem(THIS_PHONE_KEY) !== "off";
  } catch {
    return true;
  }
}

// Token refresh, switching off and signing out can overlap. Always finish earlier writes first.
function queueDeviceWrite(write: () => Promise<boolean>): Promise<boolean> {
  deviceWrite = deviceWrite.then(write).catch(() => false);
  return deviceWrite;
}

export async function finishPhoneRegistration(): Promise<void> {
  signingOut = true;
  await deviceWrite;
}

/** Saves this phone's push token on the server so Cece can ring it. */
export function registerThisPhone(tenantSlug: string, status: NativeCallStatus): Promise<boolean> {
  return queueDeviceWrite(async () => {
    if (signingOut || !phoneRingsHere() || !status.supported || !status.pushConfigured || !status.token) return false;
    const res = await fetch("/api/calls/devices", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: tenantSlug,
        device: {
          kind: status.kind,
          token: status.token,
          apnsEnvironment: status.apnsEnvironment,
          appVersion: status.appVersion,
          deviceName: status.deviceName,
        },
      }),
    });
    return res.ok;
  });
}

/** Only remember "off" once the server has stopped targeting this phone. */
export function setPhoneRinging(tenantSlug: string, on: boolean, token?: string): Promise<boolean> {
  return queueDeviceWrite(async () => {
    if (signingOut) return false;
    if (!on) {
      const res = await fetch("/api/calls/devices", {
        method: "DELETE",
        signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug, token }),
      });
      if (!res.ok) return false;
    }
    try {
      window.localStorage.setItem(THIS_PHONE_KEY, on ? "on" : "off");
      ringsWithoutStorage = undefined;
    } catch {
      ringsWithoutStorage = on;
    }
    return true;
  });
}

export type RingOutcome =
  | { rang: true; devicesRung: number }
  | { rang: false; reason: string };

/** "Call me now": the server rings this user's phones with a test call. */
export async function ringMeNow(tenantSlug: string): Promise<RingOutcome> {
  const res = await fetch("/api/calls", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId: tenantSlug }),
  });
  const body = (await res.json().catch(() => null)) as { rang?: boolean; devicesRung?: number; reason?: string; error?: string } | null;
  if (body?.rang) return { rang: true, devicesRung: body.devicesRung ?? 1 };
  return { rang: false, reason: body?.reason ?? body?.error ?? "failed" };
}

export interface CallDetails {
  id: string;
  trigger: "test" | "event";
  status: string;
  summary: string;
  opener: string;
}

export async function callAction(
  tenantSlug: string,
  callId: string,
  action: "answer" | "decline" | "end",
): Promise<CallDetails | null> {
  const res = await fetch(`/api/calls/${encodeURIComponent(callId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId: tenantSlug, action }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; call?: CallDetails } | null;
  return body?.ok && body.call ? body.call : null;
}

/** Why a ring did not happen, in the user's words. */
export function ringFailureText(reason: string, assistantName: string): string {
  switch (reason) {
    case "no_devices":
      return `No phone can ring yet. Open the CeCortex app on your phone, turn on Calls from ${assistantName}, then try again.`;
    case "push_failed":
      return "Your phone could not be reached. Check it is online and try again.";
    case "calls_unavailable":
      return "Calls are not set up on the server yet.";
    default:
      return "The call could not be placed. Try again in a moment.";
  }
}
