/**
 * The newest Android build, from this repository's GitHub releases (made by
 * .github/workflows/mobile-release.yml when an `android-v*` tag is pushed). Read at most every
 * ten minutes, so a busy download page does not hit GitHub's rate limit.
 */

export const RELEASES_URL = "https://github.com/danrave1234/cecortex/releases";
const LATEST_API = "https://api.github.com/repos/danrave1234/cecortex/releases/latest";

export interface AndroidRelease {
  version: string;
  apkUrl: string;
  sizeMb: number;
  publishedAt: string;
}

interface GithubRelease {
  tag_name?: string;
  published_at?: string;
  draft?: boolean;
  assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
}

export async function latestAndroidRelease(): Promise<AndroidRelease | null> {
  try {
    const res = await fetch(LATEST_API, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "cecortex-download-page" },
      next: { revalidate: 600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const release = (await res.json()) as GithubRelease;
    const apk = release.assets?.find((a) => a.name?.endsWith(".apk") && a.browser_download_url);
    // Only this repository's own release downloads are ever linked.
    if (!apk?.browser_download_url?.startsWith(`${RELEASES_URL}/download/`)) return null;
    return {
      version: (release.tag_name ?? "").replace(/^android-v/, ""),
      apkUrl: apk.browser_download_url,
      sizeMb: Math.round(((apk.size ?? 0) / 1_048_576) * 10) / 10,
      publishedAt: release.published_at ?? "",
    };
  } catch {
    return null;
  }
}
