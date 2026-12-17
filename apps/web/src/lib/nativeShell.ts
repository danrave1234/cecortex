/**
 * The CeCortex Android and iOS apps load this site in a web view and inject `window.Capacitor`,
 * through which the page reaches the app's own native plugins (apps/mobile). In a normal
 * browser none of this exists and every helper here says so instead of failing.
 */

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  isPluginAvailable?: (name: string) => boolean;
  Plugins?: Record<string, unknown>;
}

function capacitor(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap?.isNativePlatform?.() ? cap : null;
}

export function isNativeApp(): boolean {
  return capacitor() !== null;
}

export function nativePlatform(): "android" | "ios" | null {
  const platform = capacitor()?.getPlatform?.();
  return platform === "android" || platform === "ios" ? platform : null;
}

/** A native plugin of the app, or null in a browser or an older app build that lacks it. */
export function nativePlugin<T>(name: string): T | null {
  const cap = capacitor();
  if (!cap?.isPluginAvailable?.(name)) return null;
  return (cap.Plugins?.[name] as T | undefined) ?? null;
}

export interface PluginListener {
  remove: () => Promise<void> | void;
}

// ---------- Back button (Android) ----------

const backHandlers: Array<() => boolean> = [];

/**
 * The Android app asks the page first when Back is pressed (MainActivity calls
 * `window.__ceceNativeBack`). The newest handler that returns true has used the press, for
 * example to close an open sheet; if none does, the app steps back or closes.
 */
export function onNativeBack(handler: () => boolean): () => void {
  backHandlers.push(handler);
  if (typeof window !== "undefined") {
    (window as unknown as { __ceceNativeBack?: () => boolean }).__ceceNativeBack = () => {
      for (let i = backHandlers.length - 1; i >= 0; i--) {
        if (backHandlers[i]?.()) return true;
      }
      return false;
    };
  }
  return () => {
    const index = backHandlers.lastIndexOf(handler);
    if (index >= 0) backHandlers.splice(index, 1);
  };
}

// ---------- Signing in to Google and Facebook from the app ----------

/** The app's own address scheme, which the browser hands back to the app (apps/mobile). */
export const APP_RETURN_SCHEME = "com.cecortex.app";

interface CeceDevicePlugin {
  openAuth(options: { url: string; callbackScheme: string }): Promise<{ url?: string; cancelled?: boolean }>;
}

/**
 * Google and Facebook refuse to sign in inside an app's web view, so in the app the sign-in
 * runs in the system browser. The start request sets its one-time cookie here in the web
 * view; the browser comes back to the app with Google's or Facebook's answer, and the answer
 * is finished here, where that cookie and the user's session are. Returns false when the
 * app is too old to do this, so the caller can fall back to a normal link.
 */
export async function connectInSystemBrowser(provider: "google" | "facebook", tenantSlug: string, messenger = false): Promise<boolean> {
  const device = nativePlugin<CeceDevicePlugin>("CeceDevice");
  if (!device || typeof device.openAuth !== "function") return false;
  const extra = provider === "facebook" && messenger ? "&messenger=1" : "";
  const res = await fetch(`/api/connections/${provider}/start?tenantId=${encodeURIComponent(tenantSlug)}&app=1${extra}`, {
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as { url?: unknown; outcome?: unknown } | null;
  if (typeof body?.outcome === "string") {
    window.location.assign(`/app?connection=${encodeURIComponent(body.outcome)}`);
    return true;
  }
  if (!res.ok || typeof body?.url !== "string") throw new Error("connect_failed");
  const result = await device.openAuth({ url: body.url, callbackScheme: APP_RETURN_SCHEME });
  if (!result.url) return true;
  // The server sends the browser to com.cecortex.app://oauth/<provider>?code=…&state=… (or ?error=…).
  const returned = new URL(result.url);
  if (returned.protocol !== `${APP_RETURN_SCHEME}:` || !returned.pathname.endsWith(`/${provider}`)) return true;
  window.location.assign(`/api/connections/${provider}/callback${returned.search}`);
  return true;
}
