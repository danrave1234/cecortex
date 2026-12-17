import { publicMetadata } from "../../lib/publicSite";
import Link from "next/link";
import QRCode from "qrcode";
import { latestAndroidRelease, RELEASES_URL } from "../../lib/androidRelease";
import { siteUrl } from "../../lib/siteUrl";
import "../../components/auth/auth.css";
import "../../components/legal/legal.css";
import "./download.css";

export const metadata = publicMetadata("download");

// Re-read with the release, at most every ten minutes.
export const revalidate = 600;

/** Where people get the phone app: scan the code with the phone, or download straight on it. */
export default async function DownloadPage() {
  const release = await latestAndroidRelease();
  const shortLink = `${siteUrl()}/download/android`;
  const qr = release ? await QRCode.toString(shortLink, {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#0c0c0c", light: "#ffffff" },
  }) : "";

  return (
    <div className="auth-page legal-page download-page">
      <header className="auth-nav">
        <Link className="auth-logo" href="/">
          <img className="auth-logo-mark" src="/brand/cecortex-logo.svg" alt="" width={30} height={30} />
          <span>
            <b>CE</b>CORTEX<sup>®</sup>
          </span>
        </Link>
        <nav className="legal-nav" aria-label="Main">
          <Link href="/app">Open the web app</Link>
          <Link href="/login">Sign in</Link>
        </nav>
      </header>

      <main className="legal-main download-main">
        <p className="auth-tag">Phone app</p>
        <h1 className="auth-title">
          <span className="auth-serif">Cece on your phone.</span>
          <span className="auth-fade">Your workspace, in your pocket.</span>
        </h1>
        <p className="download-lead">
          Sign in with the same account to use your workspace, client notes and settings on your phone.
        </p>

        {release ? (
          <section className="download-card download-grid">
            <div className="download-qr">
              <div className="download-qr-code" role="img" aria-label="QR code to download the Android app" dangerouslySetInnerHTML={{ __html: qr }} />
              <span>Scan with your Android phone&apos;s camera</span>
            </div>
            <div className="download-steps">
              <h2>Android</h2>
              <p className="download-version">
                Version {release.version}
                {release.sizeMb > 0 ? ` · ${release.sizeMb} MB` : ""}
              </p>
              <a className="auth-pill auth-primary auth-inline download-cta" href="/download/android">
                Download for Android
              </a>
              <ol>
                <li>On your phone, tap Download for Android.</li>
                <li>Open the APK and follow the Android installation prompts.</li>
                <li>Sign in to CeCortex. Allow microphone access if you want to talk to Cece.</li>
              </ol>
              <p className="download-note">
                This APK comes from <a href={RELEASES_URL}>CeCortex on GitHub</a>. Incoming calls require a build
                with push notifications configured and permission to ring this phone.
              </p>
            </div>
          </section>
        ) : (
          <section className="download-card download-steps">
            <h2>Android</h2>
            <p>
              The Android download is unavailable here right now. Check <a href={RELEASES_URL}>GitHub releases</a>{" "}
              or open <Link href="/app">the web app</Link> in your phone&apos;s browser and choose{" "}
              <b>Add to Home screen</b>.
            </p>
          </section>
        )}

        <section className="download-card download-steps">
          <h2>iPhone</h2>
          <p>
            Open <Link href="/app">the web app</Link> in Safari, tap Share, then{" "}
            <b>Add to Home Screen</b>. Incoming calls from Cece require the native app.
          </p>
        </section>
      </main>
    </div>
  );
}
