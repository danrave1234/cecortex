import { NextResponse } from "next/server";
import { latestAndroidRelease } from "../../../lib/androidRelease";

/**
 * A short, stable address for the newest Android app, so the QR code on the download page never
 * goes out of date: it forwards to the latest APK on GitHub.
 */
export async function GET(request: Request) {
  const release = await latestAndroidRelease();
  return NextResponse.redirect(release ? release.apkUrl : new URL("/download?pending=1", request.url), 302);
}
