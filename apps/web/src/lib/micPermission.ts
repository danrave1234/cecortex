"use client";

/**
 * Microphone permission, asked the way each platform expects:
 * - In the Android app, through the native CeceDevice plugin, which knows when Android will no
 *   longer show its prompt ("blocked") and can open the app's settings page.
 * - In a browser or the iOS app, through the browser's own permission prompt.
 */

export type MicPermission =
  /** Allowed. */
  | "granted"
  /** Not asked yet, or asked and refused once; asking again shows the prompt. */
  | "prompt"
  /** Refused. A browser may still ask again later. */
  | "denied"
  /** Refused for good: only the system settings can allow it now. */
  | "blocked"
  /** This device or browser has no microphone access at all. */
  | "unsupported";

type NativeState = "granted" | "denied" | "prompt" | "prompt-with-rationale";

interface CeceDevicePlugin {
  checkPermissions(): Promise<{ microphone: NativeState }>;
  requestPermissions(options: { permissions: string[] }): Promise<{ microphone: NativeState }>;
  openAppSettings(): Promise<void>;
}

function nativeDevice(): CeceDevicePlugin | null {
  if (typeof window === "undefined") return null;
  const capacitor = (window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      isPluginAvailable?: (name: string) => boolean;
      Plugins?: Record<string, unknown>;
    };
  }).Capacitor;
  if (!capacitor?.isNativePlatform?.() || !capacitor.isPluginAvailable?.("CeceDevice")) return null;
  return (capacitor.Plugins?.CeceDevice as CeceDevicePlugin | undefined) ?? null;
}

/** Capacitor reports "denied" only once Android has stopped showing its prompt. */
function fromNative(state: NativeState): MicPermission {
  if (state === "granted") return "granted";
  if (state === "denied") return "blocked";
  return "prompt";
}

function hasMediaDevices(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
}

export async function checkMicPermission(): Promise<MicPermission> {
  const device = nativeDevice();
  if (device) {
    try {
      return fromNative((await device.checkPermissions()).microphone);
    } catch {
      return "prompt";
    }
  }
  if (!hasMediaDevices()) return "unsupported";
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    if (status.state === "granted") return "granted";
    if (status.state === "denied") return "denied";
    return "prompt";
  } catch {
    // Safari before 16 and some web views cannot query the microphone; asking is the only way to know.
    return "prompt";
  }
}

/** Shows the system prompt when the platform still allows it. Call it from a tap. */
export async function requestMicPermission(): Promise<MicPermission> {
  const device = nativeDevice();
  if (device) {
    try {
      return fromNative((await device.requestPermissions({ permissions: ["microphone"] })).microphone);
    } catch {
      return "denied";
    }
  }
  if (!hasMediaDevices()) return "unsupported";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // Only the decision was wanted; the microphone is opened again when she listens.
    for (const track of stream.getTracks()) track.stop();
    return "granted";
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotFoundError" || name === "NotReadableError") return "unsupported";
    return "denied";
  }
}

export function canOpenAppSettings(): boolean {
  return nativeDevice() !== null;
}

export async function openAppSettings(): Promise<boolean> {
  const device = nativeDevice();
  if (!device) return false;
  try {
    await device.openAppSettings();
    return true;
  } catch {
    return false;
  }
}
