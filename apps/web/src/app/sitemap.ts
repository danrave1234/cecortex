import type { MetadataRoute } from "next";
import { siteUrl } from "../lib/siteUrl";

/** The public pages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return ["", "/login", "/download", "/privacy", "/terms", "/data-deletion"].map((path) => ({ url: `${base}${path}` }));
}
