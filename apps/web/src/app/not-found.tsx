import Link from "next/link";
import { AuthShell } from "../components/auth/AuthShell";

/** Shown for any address that does not exist, and for admin pages to anyone who is not an admin. */
export default function NotFound() {
  return (
    <AuthShell aside={<Link className="auth-link" href="/">Home</Link>}>
      <section className="auth-panel">
        <h1 className="auth-title">Nothing here</h1>
        <p className="auth-lede">That page does not exist or has moved.</p>
        <Link className="auth-pill auth-primary" href="/app">
          Open Cece
        </Link>
      </section>
    </AuthShell>
  );
}
