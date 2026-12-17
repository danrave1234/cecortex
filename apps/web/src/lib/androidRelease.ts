/**
 * The newest Android build, from this repository's GitHub releases (made by
 * .github/workflows/mobile-release.yml when an `android-v*` tag is pushed). Read at most every
 * ten minutes, so a busy download page does not hit GitHub's rate limit.
 */

export const RELEASES_URL = "https://github.com/danrave1234/cecortex/releases";
const RELEASES_API = "https://api.github.com/repos/danrave1234/cecortex/releases";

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
  prerelease?: boolean;
  assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
}

/** Only offer a public, stable APK with the exact filename produced by mobile-release.yml. */
export function findAndroidRelease(releases: GithubRelease[]): AndroidRelease | null {
  for (const release of releases) {
    const version = release.tag_name?.match(/^android-v(\d+\.\d+\.\d+)$/)?.[1];
    if (!version || release.draft || release.prerelease) continue;
    const name = `cecortex-${version}.apk`;
    const apkUrl = `${RELEASES_URL}/download/${release.tag_name}/${name}`;
    const apk = release.assets?.find((a) => a.name === name && a.browser_download_url === apkUrl);
    if (!apk) continue;
    return {
      version,
      apkUrl,
      sizeMb: Math.round(((apk.size ?? 0) / 1_048_576) * 10) / 10,
      publishedAt: release.published_at ?? "",
    };
  }
  return null;
}

export async function latestAndroidRelease(): Promise<AndroidRelease | null> {
  try {
    const res = await fetch(RELEASES_API, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "cecortex-download-page" },
      next: { revalidate: 600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    return findAndroidRelease(await res.json());
  } catch {
    return null;
  }
}
