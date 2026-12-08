import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "CeCortex — Phase 1 Workspace Foundation",
  description:
    "Multi-tenant real estate AI assistant platform foundation: RBAC, white-label branding, proactive voice calling policies, quotas, and audit logs.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
