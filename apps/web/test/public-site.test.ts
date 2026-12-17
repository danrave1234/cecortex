import { describe, expect, it } from "vitest";
import { findAndroidRelease, RELEASES_URL } from "../src/lib/androidRelease";
import { requestCredits, TOP_UPS } from "../src/lib/creditTopUps";
import { initialSignInStep, SIGN_UP_PATH } from "../src/lib/signInSteps";

describe("customer entry points", () => {
  it("opens registration from Start free, keeps regular sign-in and prioritizes expired links", () => {
    const target = new URL(SIGN_UP_PATH, "https://example.test");
    expect(target.pathname).toBe("/login");
    const mode = target.searchParams.get("mode");
    expect(initialSignInStep(mode, null)).toBe("create");
    expect(initialSignInStep(undefined, null)).toBe("identifier");
    expect(initialSignInStep("forgot", null)).toBe("forgot");
    expect(initialSignInStep(mode, "reset")).toBe("forgot");
    expect(initialSignInStep(mode, "link")).toBe("confirm");
  });
});

describe("Android download", () => {
  const apk = {
    name: "cecortex-0.1.0.apk", size: 1048576,
    browser_download_url: RELEASES_URL + "/download/android-v0.1.0/cecortex-0.1.0.apk",
  };
  const stable = { tag_name: "android-v0.1.0", assets: [apk] };

  it("keeps the Android release visible after another platform publishes", () => {
    expect(findAndroidRelease([{ tag_name: "desktop-v2.0.0" }, stable])).toMatchObject({
      version: "0.1.0", apkUrl: apk.browser_download_url, sizeMb: 1,
    });
  });

  it("skips drafts, previews, mismatched filenames and off-site downloads", () => {
    expect(findAndroidRelease([
      { ...stable, draft: true }, { ...stable, prerelease: true },
      { ...stable, tag_name: "android-v0.2.0" },
      { ...stable, assets: [{ ...apk, name: "other.apk" }] },
      { ...stable, assets: [{ ...apk, browser_download_url: "https://example.org/app.apk" }] },
    ])).toBeNull();
  });
});

describe("prepaid credit requests", () => {
  it("uses the same email and price for the homepage and signed-in customers", () => {
    for (const amount of TOP_UPS) {
      const home = new URL(requestCredits(amount));
      const account = new URL(requestCredits(amount, { workspace: "A & B", email: "owner+shop@example.org" }));
      expect(home.protocol).toBe("mailto:");
      expect(home.pathname).toBe("danravekeh123@gmail.com");
      expect(home.searchParams.get("subject")).toContain("₱" + amount.toLocaleString("en-PH"));
      expect(account.searchParams.get("subject")).toBe(home.searchParams.get("subject"));
      expect(account.searchParams.get("body")).toContain('"A & B" (account owner+shop@example.org)');
      expect(home.searchParams.has("body")).toBe(false);
    }
  });
});
