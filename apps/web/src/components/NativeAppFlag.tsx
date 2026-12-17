"use client";

import { useEffect } from "react";

/**
 * Marks <html data-native-app> when the page runs inside the CeCortex Android or iOS app,
 * whose native shell injects `window.Capacitor`. CSS uses it to drop web-only links.
 */
export function NativeAppFlag() {
  useEffect(() => {
    const capacitor = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (capacitor?.isNativePlatform?.()) {
      document.documentElement.setAttribute("data-native-app", "");
    }
  }, []);
  return null;
}
