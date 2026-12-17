import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CREDIT_RULES } from "@cecortex/domain";
import sitemap from "../src/app/sitemap";
import robots from "../src/app/robots";
import { lessons } from "../src/components/public/LaunchContent";
import {
  isLaunchSlug,
  launchSlugs,
  publicMetadata,
  publicSchema,
  publicSlugs,
  publicUrl,
  sharePath,
  starterCredits,
} from "../src/lib/publicSite";

const origin = "https://public.example.test";
const pages = [
  "ai-business-assistant",
  "ai-assistant-philippines",
  "for-online-sellers",
  "for-freelancers",
  "for-salons",
  "for-catering",
  "voice-assistant",
  "customer-memory",
  "pricing",
  "guides",
];
beforeEach(() => {
  vi.stubEnv("SITE_URL", origin + "/");
});
afterEach(() => vi.unstubAllEnvs());

describe("public discovery", () => {
  it("only publishes the fifteen agreed pages", () => {
    expect(launchSlugs).toEqual(pages);
    expect(
      sitemap()
        .map((item) => item.url)
        .sort(),
    ).toEqual(
      ["", ...pages, "privacy", "terms", "download", "data-deletion"].map((slug) => origin + "/" + slug).sort(),
    );
    expect(robots()).toMatchObject({
      sitemap: origin + "/sitemap.xml",
      rules: {
        allow: "/",
        disallow: expect.arrayContaining(["/login", "/auth", "/account", "/admin", "/app", "/api"]),
      },
    });
  });
  it.each(publicSlugs)("keeps metadata and structured data on the same page (%s)", (slug) => {
    const meta = publicMetadata(slug);
    const canonical = origin + "/" + slug;
    expect(meta.alternates?.canonical).toBe(canonical);
    expect(meta.robots).toEqual({ index: true, follow: true });
    expect(meta.openGraph).toMatchObject({
      url: canonical,
      title: meta.title,
      description: meta.description,
      images: [{ url: origin + sharePath, width: 1200, height: 630, type: "image/png" }],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: meta.title,
      description: meta.description,
      images: [{ url: origin + sharePath, alt: expect.stringContaining("Cece") }],
    });
    expect(publicSchema(slug)).toMatchObject({
      "@context": "https://schema.org",
      url: canonical,
      description: meta.description,
      name: meta.title,
    });
  });
  it("retains distinct titles, descriptions, headings and actual instructions", () => {
    const all = publicSlugs.map(publicMetadata);
    expect(new Set(all.map((meta) => meta.title)).size).toBe(15);
    expect(new Set(all.map((meta) => meta.description)).size).toBe(15);
    expect(new Set(launchSlugs.map((slug) => lessons[slug].title.join(" "))).size).toBe(10);
    for (const slug of launchSlugs) {
      expect(lessons[slug].steps.length).toBeGreaterThanOrEqual(3);
      for (const related of lessons[slug].related) {
        expect(isLaunchSlug(related)).toBe(true);
        expect(related).not.toBe(slug);
      }
    }
  });
  it("does not accept unrelated dynamic routes or inherited object names", () => {
    for (const value of [
      "unknown",
      "__proto__",
      "constructor",
      "auth",
      "admin",
      "login",
      "pricing?utm_source=test",
      "../app",
    ])
      expect(isLaunchSlug(value)).toBe(false);
  });
  it("uses the real credit grant and clean origin", () => {
    vi.stubEnv("SITE_URL", origin + "?utm_source=group");
    expect(publicUrl("pricing")).toBe(origin + "/pricing");
    expect(starterCredits).toBe(DEFAULT_CREDIT_RULES.starterCredits);
    expect(lessons.pricing.intro).toContain(starterCredits + " free credits");
  });
  it("ships a PNG with the actual share dimensions", () => {
    const png = readFileSync(new URL("../public" + sharePath, import.meta.url));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });
});
