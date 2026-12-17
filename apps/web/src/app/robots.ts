import type { MetadataRoute } from "next";
import { publicUrl } from "../lib/publicSite";

/** Search engines may read the public pages; the app, admin, sign-in callbacks and API are private. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/app", "/admin", "/api", "/auth", "/login", "/account"] },
    sitemap: new URL("/sitemap.xml", publicUrl("")).href,
  };
}
