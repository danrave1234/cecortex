import type { Metadata } from "next";
import Link from "next/link";
import QRCode from "qrcode";
import { latestAndroidRelease, RELEASES_URL } from "../../lib/androidRelease";
import { siteUrl } from "../../lib/siteUrl";
import "../../components/auth/auth.css";
import "../../components/legal/legal.css";
import "./download.css";

export const metadata: Metadata = {
  title: "Get the phone app | CeCortex",
  description: "Install CeCortex on your Android phone: Cece in your pocket, and calls from her when something urgent comes in.",
};

// Re-read with the release, at most every ten minutes.
export const revalidate = 600;

/** Where people get the phone app: scan the code with the phone, or download straight on it. */
export default async function DownloadPage({ searchParams }: { searchParams: Promise<{ pending?: string }> }) {
  const [release, params] = await Promise.all([latestAndroidRelease(), searchParams]);
  const shortLink = `${siteUrl()}/download/android`;
  const qr = await QRCode.toString(shortLink, {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#0c0c0c", light: "#ffffff" },
  });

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
        <h1>Cece on your phone</h1>
        <p className="download-lead">
          The same Cece, in your pocket: talk to her hands-free, and let her call you through the app when something
          urgent comes in.
        </p>

        {release ? (
          <section className="download-grid">
            <div className="download-qr">
              <div className="download-qr-code" aria-label="QR code to download the Android app" dangerouslySetInnerHTML={{ __html: qr }} />
              <span>Scan with your Android phone&apos;s camera</span>
            </div>
            <div className="download-steps">
              <h2>Android</h2>
              <p className="download-version">
                Version {release.version}
                {release.sizeMb > 0 ? ` · ${release.sizeMb} MB` : ""}
              </p>
              <a className="download-button" href="/download/android">
                Download for Android
              </a>
              <ol>
                <li>Scan the code, or open this page on your phone and tap Download.</li>
                <li>Open the downloaded file. Android asks once to allow installs from your browser; allow it.</li>
                <li>Install, open CeCortex, sign in and allow the microphone.</li>
              </ol>
              <p className="download-note">
                New versions arrive inside the app, so you only download it once. It comes straight from CeCortex&apos;s{" "}
                <a href={RELEASES_URL}>GitHub releases</a>, signed with our key, rather than from the Play Store.
              </p>
            </div>
          </section>
        ) : (
          <section className="download-steps">
            <h2>Android</h2>
            <p>
              {params.pending
                ? "The first Android release is being built. Check back shortly."
                : "The Android app is on its way. Check back shortly."}{" "}
              Until then, open <Link href="/app">the web app</Link> in your phone&apos;s browser and choose{" "}
              <b>Add to Home screen</b>.
            </p>
          </section>
        )}

        <section className="download-steps">
          <h2>iPhone</h2>
          <p>
            Coming later. For now, open <Link href="/app">the web app</Link> in Safari, tap Share, then{" "}
            <b>Add to Home Screen</b>. Everything works except calls from Cece.
          </p>
        </section>
      </main>
    </div>
  );
}
