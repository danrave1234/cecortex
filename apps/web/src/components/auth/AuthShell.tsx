import Link from "next/link";
import type { ReactNode } from "react";
import "./auth.css";

/** The frame shared by sign-in and workspace setup: the homepage's wordmark, canvas and type. */
export function AuthShell({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="auth-page">
      <header className="auth-nav">
        <Link className="auth-logo" href="/">
          <img className="auth-logo-mark" src="/brand/cecortex-logo.svg" alt="" width={30} height={30} />
          <span>
            <b>CE</b>CORTEX<sup>®</sup>
          </span>
        </Link>
        {aside}
      </header>
      <main className="auth-main">{children}</main>
    </div>
  );
}
