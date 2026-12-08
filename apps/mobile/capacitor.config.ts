import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The app is a native shell around the Cece web app, so it loads the hosted site rather than
 * a bundled copy: the UI and the server API ship together and stay in step.
 *
 * CECORTEX_APP_URL is read when `cap sync` runs and is baked into the native projects.
 * Release builds must set it to the public https address. The default is the dev server on
 * this machine, reached from a phone or emulator through `adb reverse tcp:3210 tcp:3210`:
 * as localhost the page counts as a secure context, so the microphone works, and the API
 * treats it as the developer's own machine.
 */
const DEV_URL = "http://localhost:3210/mobile";
const appUrl = (process.env.CECORTEX_APP_URL ?? "").trim() || DEV_URL;

if (process.env.CECORTEX_RELEASE === "1" && !appUrl.startsWith("https://")) {
  throw new Error("Release builds need CECORTEX_APP_URL set to an https:// address.");
}

const config: CapacitorConfig = {
  appId: "com.cecortex.app",
  appName: "CeCortex",
  webDir: "www",
  server: {
    url: appUrl,
    // Plain http is only allowed for a local dev server; the microphone also needs https.
    cleartext: appUrl.startsWith("http://"),
    // Shown when the site cannot be reached, so the user sees a reason and a retry.
    errorPath: "offline.html",
  },
  android: {
    allowMixedContent: false,
  },
  ios: {
    contentInset: "never",
  },
};

export default config;
