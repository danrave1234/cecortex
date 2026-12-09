"use client";

/** The last resort when the whole layout fails: no shared styles can be relied on here. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#000", color: "#fff", fontFamily: "system-ui, sans-serif" }}>
        <main style={{ textAlign: "center", padding: 24 }}>
          <h1 style={{ fontWeight: 500 }}>CeCortex could not load</h1>
          <p style={{ color: "#bbb" }}>Please try again in a moment.</p>
          <button type="button" onClick={reset} style={{ marginTop: 12, padding: "10px 22px", borderRadius: 999, border: "1px solid #fff", background: "#fff", color: "#000", cursor: "pointer" }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
