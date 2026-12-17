"use client";

/**
 * On-device speech recognition through the browser's Web Speech API (Chrome and Edge 139 and
 * later). The audio stays on the machine and costs nothing, so Cece can listen out for
 * "Hey Cece" on standby without uploading every sound she hears for transcription.
 *
 * Browsers without it report "unavailable" and cannot arm passive wake.
 */

export type OnDeviceSpeechStatus = "available" | "downloadable" | "downloading" | "unavailable";

const LANGS = ["en-US"];

interface LanguagePackOptions {
  langs: string[];
  processLocally: boolean;
}

/** The static methods the on-device extension adds to the recognition constructor. */
interface OnDeviceRecognitionStatics {
  available?: (options: LanguagePackOptions) => Promise<string>;
  install?: (options: LanguagePackOptions) => Promise<boolean>;
}

/**
 * Android's WebView (the CeCortex Android app) exposes these methods but has no on-device
 * recognizer behind them: calling one makes WebView kill the page, which closes the app.
 * Its user agent carries "; wv)".
 */
function isAndroidWebView(): boolean {
  return typeof navigator !== "undefined" && /;\s*wv\)/.test(navigator.userAgent);
}

function recognitionConstructor(): OnDeviceRecognitionStatics | null {
  if (typeof window === "undefined" || isAndroidWebView()) return null;
  const w = window as unknown as {
    SpeechRecognition?: OnDeviceRecognitionStatics;
    webkitSpeechRecognition?: OnDeviceRecognitionStatics;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const asStatus = (value: string): OnDeviceSpeechStatus =>
  value === "available" || value === "downloadable" || value === "downloading" ? value : "unavailable";

/** Whether English can be recognised on this device, or could be once its language pack is fetched. */
export async function checkOnDeviceSpeech(): Promise<OnDeviceSpeechStatus> {
  try {
    const ctor = recognitionConstructor();
    if (typeof ctor?.available !== "function") return "unavailable";
    return asStatus(await ctor.available({ langs: LANGS, processLocally: true }));
  } catch {
    return "unavailable";
  }
}

/**
 * Asks the browser to fetch its English speech pack, about 60 MB, stored once by the browser.
 * Call it from a click: browsers may refuse the download without a user gesture.
 */
export async function installOnDeviceSpeech(): Promise<OnDeviceSpeechStatus> {
  try {
    const ctor = recognitionConstructor();
    if (typeof ctor?.install !== "function") return "unavailable";
    const installed = await ctor.install({ langs: LANGS, processLocally: true });
    return installed ? await checkOnDeviceSpeech() : "unavailable";
  } catch {
    return "unavailable";
  }
}

/** Makes a recognition session run on the device. It then fails rather than falling back to a server. */
export function requireOnDevice(recognition: object): void {
  if (!("processLocally" in recognition)) throw new Error("Local speech is unavailable");
  recognition.processLocally = true;
  if (recognition.processLocally !== true) throw new Error("Local speech was not enabled");
}
