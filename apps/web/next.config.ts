import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  // A second dev server (for example one serving the mobile app) needs its own build folder,
  // or it and the first overwrite each other's files.
  distDir: process.env.NEXT_DIST_DIR?.trim() || ".next",
  transpilePackages: ["@cecortex/domain", "@cecortex/db", "@cecortex/ai"],
  serverExternalPackages: ["@andresaya/edge-tts"],
  outputFileTracingRoot: path.join(currentDir, "../../"),
  poweredByHeader: false,
  // The sample-data demo and phone screen are gone. Old links and the phone apps, which open
  // /mobile, land on the signed-in app instead (it has its own phone layout).
  async redirects() {
    return [
      { source: "/demo", destination: "/app", permanent: false },
      { source: "/mobile", destination: "/app", permanent: false },
    ];
  },
  async headers() {
    return [
      // Include redirects and callbacks that may never render an HTML head.
      ...["app", "account", "admin", "api", "auth", "login"].map((prefix) => ({
        source: `/${prefix}/:path*`,
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      })),
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          // The app listens through the microphone, so it must never be embedded in another site's page.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
