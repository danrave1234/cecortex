import type { MetadataRoute } from "next";
import { publicSlugs, publicUrl } from "../lib/publicSite";

/** The public pages. */
export default function sitemap(): MetadataRoute.Sitemap {
  return publicSlugs.map((slug) => ({ url: publicUrl(slug) }));
}
