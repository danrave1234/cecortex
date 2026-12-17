import Link from "next/link";
import type { ReactNode } from "react";
import "../auth/auth.css";
import "./legal.css";

/** Where people write about their data and these terms. Shown on every legal page. */
export const LEGAL_CONTACT = "danravekeh123@gmail.com";
export const LEGAL_UPDATED = "12 December 2026";

/** The frame of the privacy, terms and data deletion pages: the site's wordmark and type. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth-page legal-page">
      <header className="auth-nav">
        <Link className="auth-logo" href="/">
          <img className="auth-logo-mark" src="/brand/cecortex-logo.svg" alt="" width={30} height={30} />
          <span>
            <b>CE</b>CORTEX<sup>®</sup>
          </span>
        </Link>
        <nav className="legal-nav" aria-label="Legal">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/data-deletion">Delete your data</Link>
        </nav>
      </header>
      <main className="legal-main">
        <p className="auth-tag">Legal</p>
        <h1>{title}</h1>
        <p className="legal-updated">Last updated {LEGAL_UPDATED}</p>
        {children}
        <p className="legal-contact">
          Questions: <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a>
        </p>
      </main>
    </div>
  );
}
