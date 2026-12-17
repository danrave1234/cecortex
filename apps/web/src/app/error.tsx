"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AuthShell } from "../components/auth/AuthShell";

/** A page that failed to render. The cause goes to the logs; the visitor gets a way forward. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[page] render failed", error.digest ?? error.message);
  }, [error]);

  return (
    <AuthShell aside={<Link className="auth-link" href="/">Home</Link>}>
      <section className="auth-panel">
        <h1 className="auth-title">Something went wrong</h1>
        <p className="auth-lede">This page could not load. Try again; if it keeps happening, sign out and back in.</p>
        <button type="button" className="auth-pill auth-primary" onClick={reset}>
          Try again
        </button>
      </section>
    </AuthShell>
  );
}
