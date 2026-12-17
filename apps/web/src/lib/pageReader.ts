import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { CecePageLike } from "@cecortex/domain";

/**
 * Reads public web pages the user links, so Cece can answer from what a page says instead of
 * guessing from its address. The server makes the request, so every address is checked first:
 * only http and https on the usual ports, never a private, loopback or link-local address
 * (checked again after every redirect), at most a few redirects, a short timeout and a size cap.
 */

const MAX_LINKS_PER_TURN = 2;
const MAX_REDIRECTS = 3;
const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 6000;

/** Sites that show a sign-in page instead of the post to a server; reading them needs a connected account. */
const SIGN_IN_SITES: Array<[RegExp, string]> = [
  [/(^|\.)(facebook\.com|fb\.com|fb\.watch|messenger\.com)$/, "Facebook only shows posts to signed-in people, so it needs the Facebook Page connected"],
  [/(^|\.)instagram\.com$/, "Instagram only shows posts to signed-in people"],
  [/(^|\.)(x\.com|twitter\.com)$/, "X only shows posts to signed-in people"],
  [/(^|\.)linkedin\.com$/, "LinkedIn only shows posts to signed-in people"],
];

/** The links in a message, in order, without duplicates or trailing punctuation. */
export function linksIn(message: string): string[] {
  const found = message.match(/https?:\/\/[^\s<>"']+/gi) ?? [];
  const cleaned = found.map((u) => u.replace(/[).,;:!?\]]+$/, ""));
  return [...new Set(cleaned)].slice(0, MAX_LINKS_PER_TURN);
}

function isPrivateV4(ip: string): boolean {
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) || a >= 224
  );
}

/** True for any address a public page could not have: private, loopback, link-local, mapped or reserved. */
export function isPrivateAddress(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (isIP(lower) === 4) return isPrivateV4(lower);
  if (isIP(lower) !== 6) return true;
  if (lower === "::" || lower === "::1") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped?.[1]) return isPrivateV4(mapped[1]);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(lower) || lower.startsWith("64:ff9b:") || lower.startsWith("2001:db8:");
}

/** Why an address may not be fetched, or null when it may. */
async function refusal(url: URL): Promise<string | null> {
  if (url.protocol !== "https:" && url.protocol !== "http:") return "only web addresses can be read";
  if (url.username || url.password) return "addresses with a sign-in in them are not read";
  if (url.port && url.port !== "80" && url.port !== "443") return "that address uses an unusual port";
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || /\.(local|localhost|internal|lan|home|corp)$/.test(host)) {
    return "that address is not on the public web";
  }
  for (const [pattern, reason] of SIGN_IN_SITES) if (pattern.test(host)) return reason;
  if (isIP(host)) return isPrivateAddress(host) ? "that address is not on the public web" : null;
  try {
    const addresses = await lookup(host, { all: true, verbatim: true });
    if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
      return "that address is not on the public web";
    }
  } catch {
    return "that site could not be found";
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (whole, code: string) => {
    const key = code.toLowerCase();
    if (key.startsWith("#x")) return String.fromCodePoint(parseInt(key.slice(2), 16) || 32);
    if (key.startsWith("#")) return String.fromCodePoint(Number(key.slice(1)) || 32);
    return ENTITIES[key] ?? whole;
  });
}

function metaContent(html: string, name: string): string {
  const re = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i");
  const tag = re.exec(html)?.[0] ?? "";
  return decodeEntities(/content=["']([^"']*)["']/i.exec(tag)?.[1] ?? "").trim();
}

/** The title and readable text of an HTML page: scripts, styles, menus and markup removed. */
export function readableText(html: string): { title: string; text: string } {
  const title =
    metaContent(html, "og:title") || decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").trim();
  const description = metaContent(html, "og:description") || metaContent(html, "description");
  const body = html
    .replace(/<(script|style|noscript|svg|template|iframe|head|nav|footer|form)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|br|tr|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return { title: title.replace(/\s+/g, " "), text: [description, text].filter(Boolean).join("\n").slice(0, 20000) };
}

async function readBodyCapped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    size += value.byteLength;
    chunks.push(value);
    if (size >= MAX_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
}

/** Reads one public page, following a few redirects and checking each address. */
export async function readPage(rawUrl: string): Promise<CecePageLike> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { url: rawUrl, ok: false, reason: "that is not a complete web address" };
  }
  const shown = url.toString();
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const refused = await refusal(url);
      if (refused) return { url: shown, ok: false, reason: refused };
      const res = await fetch(url, {
        redirect: "manual",
        headers: { "User-Agent": "CeCortexPageReader/1.0", Accept: "text/html, text/plain;q=0.9" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!next) return { url: shown, ok: false, reason: "the site redirected without saying where" };
        url = new URL(next, url);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        await res.body?.cancel().catch(() => {});
        return { url: shown, ok: false, reason: "the site needs a sign-in or blocks automatic reading" };
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return { url: shown, ok: false, reason: `the site answered with error ${res.status}` };
      }
      const type = res.headers.get("content-type") ?? "";
      if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) {
        await res.body?.cancel().catch(() => {});
        return { url: shown, ok: false, reason: "it is not a web page, so it was not read" };
      }
      const raw = await readBodyCapped(res);
      const page = /text\/plain/i.test(type) ? { title: "", text: raw.slice(0, 20000) } : readableText(raw);
      if (page.text.length < 80) {
        return { url: shown, ok: false, reason: "the page had almost no readable text, often a sign-in wall or an app that needs a browser" };
      }
      return { url: shown, ok: true, title: page.title, text: page.text };
    }
    return { url: shown, ok: false, reason: "the site redirected too many times" };
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { url: shown, ok: false, reason: timedOut ? "the site took too long to answer" : "the site could not be reached" };
  }
}

/** Reads the links in a message, at most two, side by side. */
export async function readLinkedPages(message: string): Promise<CecePageLike[]> {
  const links = linksIn(message);
  return links.length === 0 ? [] : Promise.all(links.map(readPage));
}
