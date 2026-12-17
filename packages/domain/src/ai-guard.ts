/**
 * Checks on what goes into and comes out of the assistant, kept free of any framework so
 * they can be tested on their own.
 *
 * Three kinds of text are not trusted: what a browser sends (it can be any program), what a
 * customer wrote (it can be worded as an instruction), and what the model returns (it can
 * have been steered by either). Everything here is deterministic, so none of it depends on
 * the model choosing to behave.
 */

/** `URL` exists in every runtime this package runs in; the package is compiled without DOM or Node types. */
interface ParsedUrl {
  protocol: string;
  host: string;
  username: string;
  password: string;
  href: string;
}
declare const URL: new (input: string) => ParsedUrl;

/** Size limits for one assistant turn. Anything longer is cut or refused before it costs tokens. */
export const TURN_LIMITS = {
  messageChars: 2000,
  historyTurns: 24,
  historyTurnChars: 1000,
  inquiries: 20,
  speechChars: 600,
  factChars: 240,
  nameChars: 60,
} as const;

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** A string no longer than `maxChars` with control characters removed; anything not a string is "". */
export function clampText(value: unknown, maxChars: number): string {
  if (typeof value !== "string" || maxChars <= 0) return "";
  return value.replace(CONTROL_CHARACTERS, "").trim().slice(0, maxChars).trim();
}

const TENANT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/** True for a workspace slug: lower-case letters, digits and inner hyphens, 1 to 64 characters. */
export function isTenantSlug(value: unknown): value is string {
  return typeof value === "string" && TENANT_SLUG.test(value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True for a database id (a UUID in its usual text form). Ids that arrive in a request are
 * checked with this before they reach a query, so anything else is refused without a lookup.
 */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export interface ChatHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * Keeps only real conversation turns from client-supplied history. A caller could otherwise
 * send a turn with role "system" and have it obeyed as one of the assistant's rules.
 */
export function sanitizeChatHistory(
  raw: unknown,
  maxTurns: number = TURN_LIMITS.historyTurns,
  maxTurnChars: number = TURN_LIMITS.historyTurnChars,
): ChatHistoryTurn[] {
  if (!Array.isArray(raw) || maxTurns <= 0) return [];
  const turns: ChatHistoryTurn[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant") continue;
    const text = clampText(content, maxTurnChars);
    if (text) turns.push({ role, content: text });
  }
  return turns.slice(-maxTurns);
}

/**
 * The address the app may open for the assistant, or null. Only web pages and paths inside
 * the app pass: `javascript:` and `data:` addresses run code in the user's session, and an
 * address with a user name in it ("https://bank.com@evil.example") shows one site and opens another.
 */
export function safeBrowserTarget(target: unknown): string | null {
  const value = clampText(target, 2000);
  if (!value) return null;
  if (value.startsWith("/")) {
    return value.startsWith("//") || value.includes("\\") ? null : value;
  }
  let url: ParsedUrl;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  return url.href;
}

function hostnameOf(host: string): string {
  const value = host.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.split(":")[0] ?? "";
}

/** True when a Host header value names this machine. */
export function isLoopbackHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const name = hostnameOf(host);
  return name === "localhost" || name === "127.0.0.1" || name === "[::1]";
}

/** True for an http(s) address on this machine, the only place a local voice service may live. */
export function isLoopbackUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value.trim());
    return (url.protocol === "http:" || url.protocol === "https:") && isLoopbackHost(url.host) && !url.username;
  } catch {
    return false;
  }
}

/**
 * True when a browser on another site made the request. Browsers state where a request came
 * from in `Sec-Fetch-Site` and `Origin`; a request carrying neither is not from a page at all
 * and is left to the access check.
 */
export function isCrossSiteRequest(headers: {
  host: string | null;
  origin: string | null;
  secFetchSite: string | null;
}): boolean {
  const site = headers.secFetchSite?.trim().toLowerCase();
  if (site && site !== "same-origin" && site !== "none") return true;
  const origin = headers.origin?.trim();
  if (!origin) return false;
  try {
    return new URL(origin).host.toLowerCase() !== (headers.host ?? "").trim().toLowerCase();
  } catch {
    return true;
  }
}

export interface RateLimitDecision {
  allowed: boolean;
  /** How long until the caller may try again; 0 when allowed. */
  retryAfterMs: number;
}

export interface RateLimiter {
  take(key: string, now: number): RateLimitDecision;
}

/**
 * Counts requests per key in fixed windows. It lives in one server process, which is enough
 * to stop a single caller draining a paid model; several servers need a shared store instead.
 */
export function createRateLimiter(options: { limit: number; windowMs: number; maxKeys?: number }): RateLimiter {
  const limit = Math.max(1, Math.floor(options.limit));
  const windowMs = Math.max(1, Math.floor(options.windowMs));
  const maxKeys = Math.max(1, Math.floor(options.maxKeys ?? 5000));
  const windows = new Map<string, { startedAt: number; count: number }>();

  return {
    take(key, now) {
      const current = windows.get(key);
      if (!current || now - current.startedAt >= windowMs) {
        if (!current && windows.size >= maxKeys) {
          // Expired windows go first; if every key is still live the oldest is dropped, so memory stays bounded.
          for (const [k, w] of windows) if (now - w.startedAt >= windowMs) windows.delete(k);
          const oldest = windows.keys().next();
          if (windows.size >= maxKeys && !oldest.done) windows.delete(oldest.value);
        }
        windows.delete(key);
        windows.set(key, { startedAt: now, count: 1 });
        return { allowed: true, retryAfterMs: 0 };
      }
      if (current.count >= limit) {
        return { allowed: false, retryAfterMs: Math.max(1, current.startedAt + windowMs - now) };
      }
      current.count += 1;
      return { allowed: true, retryAfterMs: 0 };
    },
  };
}

/**
 * A path inside this app to send someone to after sign-in, or the fallback. Anything else
 * (another site, a protocol-relative address) is replaced, so a crafted sign-in link cannot
 * hand a signed-in user to someone else's page.
 */
export function safeInternalPath(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const path = value.trim();
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.length > 200) {
    return fallback;
  }
  // URL parsers drop tabs and line breaks, so "/\t/evil.example" would become "//evil.example".
  // Any control or space character is refused; percent-encoded ones stay inside the path.
  if (/[\u0000-\u001F\u007F\s]/.test(path)) return fallback;
  return path;
}

/**
 * A workspace slug from a business name, with a random tail so two businesses of one name
 * do not clash. Accents are folded and anything that is not a letter or digit becomes a hyphen.
 */
export function slugFromBusinessName(name: string, randomTail: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  const tail = randomTail.toLowerCase().replace(/[^a-z0-9]/g, "") || "0";
  return `${base || "workspace"}-${tail}`;
}
