import type { MetadataRoute } from "next";
import { siteUrl } from "../lib/siteUrl";

/** Search engines may read the public pages; the app, admin, sign-in callbacks and API are private. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/app", "/admin", "/api", "/auth"] },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
