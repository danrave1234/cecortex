"use client";

import { useEffect, useState } from "react";

/** What the Android app's AppUpdate plugin returns (apps/mobile/android/.../AppUpdatePlugin.java). */
interface AppUpdateInfo {
  versionName: string;
  versionCode: number;
  updatesEnabled: boolean;
}

interface AppUpdateCheck {
  status: "up_to_date" | "update_available" | "disabled" | "error";
  latestVersion?: string;
  message?: string;
}

interface AppUpdatePlugin {
  getInfo(): Promise<AppUpdateInfo>;
  checkForUpdate(): Promise<AppUpdateCheck>;
}

/**
 * The native shell injects `window.Capacitor` into the page it loads. In a normal browser, and
 * in the iOS app (which the App Store updates), there is no AppUpdate plugin and this is null.
 */
function nativeUpdatePlugin(): AppUpdatePlugin | null {
  const capacitor = (window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      isPluginAvailable?: (name: string) => boolean;
      Plugins?: Record<string, unknown>;
    };
  }).Capacitor;
  if (!capacitor?.isNativePlatform?.() || !capacitor.isPluginAvailable?.("AppUpdate")) return null;
  return (capacitor.Plugins?.AppUpdate as AppUpdatePlugin | undefined) ?? null;
}

/** Version and "Check for updates" in the settings drawer, shown only inside the Android app. */
export function AppUpdateSettings() {
  const [plugin, setPlugin] = useState<AppUpdatePlugin | null>(null);
  const [info, setInfo] = useState<AppUpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const found = nativeUpdatePlugin();
    if (!found) return;
    setPlugin(found);
    found.getInfo().then(setInfo).catch(() => setInfo(null));
  }, []);

  if (!plugin || !info) return null;

  const check = async () => {
    setChecking(true);
    setNote(null);
    try {
      const result = await plugin.checkForUpdate();
      // An available update opens the native dialog, so only the other outcomes need a note.
      if (result.status !== "update_available") {
        setNote(result.message ?? "You have the latest version.");
      }
    } catch {
      setNote("Could not check for updates.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="drawer-group">
      <span className="drawer-label">App version {info.versionName}</span>
      {info.updatesEnabled ? (
        <button type="button" className="drawer-test-btn" onClick={check} disabled={checking}>
          {checking ? "Checking…" : "Check for updates"}
        </button>
      ) : null}
      {note || !info.updatesEnabled ? (
        <p className="memory-drawer-note">
          {note ?? "This is a development build, so it does not update itself."}
        </p>
      ) : null}
    </div>
  );
}
