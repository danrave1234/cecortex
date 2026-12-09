/** The public address of the site, from SITE_URL; the production address when it is not set. */
export function siteUrl(): string {
  const configured = process.env.SITE_URL?.trim().replace(/\/+$/, "");
  return configured && /^https?:\/\/[^/\s]+$/.test(configured) ? configured : "https://cecortex.vercel.app";
}
