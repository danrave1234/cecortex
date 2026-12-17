import { createHmac } from "node:crypto";
import type { FacebookConfig } from "./facebook";

export const GRAPH_VERSION = "v25.0";
export const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
export const TIMEOUT_MS = 8000;

type FacebookFailure =
  | "not_connected" | "expired" | "not_configured" | "permissions" | "rate_limit"
  | "unavailable" | "not_found" | "no_page" | "choose_page" | "messenger_missing"
  | "invalid_thread" | "invalid_post" | "invalid_date" | "invalid_request";

export class FacebookError extends Error {
  constructor(readonly reason: FacebookFailure) {
    super(reason);
  }
}

/** Keep credentials out of URLs, redirects, caches, logs and tool results. */
export async function graph<T>(
  cfg: FacebookConfig,
  path: string,
  token: string,
  params: Record<string, string> = {},
  method: "GET" | "DELETE" = "GET",
): Promise<T> {
  const url = new URL(`${GRAPH}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("appsecret_proof", createHmac("sha256", cfg.appSecret).update(token).digest("hex"));
  const response = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
    cache: "no-store",
  });
  const data = await response.json().catch(() => null) as
    (T & { error?: { code?: number; error_subcode?: number } }) | null;
  if (!response.ok || !data || data.error) {
    const code = data?.error?.code;
    if (code === 190) throw new FacebookError("expired");
    if (response.status === 429 || [4, 17, 32, 613].includes(code ?? -1)) throw new FacebookError("rate_limit");
    if (response.status === 403 || code === 10 || code === 200) throw new FacebookError("permissions");
    if (response.status === 404 || data?.error?.error_subcode === 33) throw new FacebookError("not_found");
    throw new FacebookError("unavailable");
  }
  return data;
}

interface Paging {
  next?: string;
  cursors?: { after?: string };
}

// Meta can return short or empty pages before the last. Never fetch a supplied
// URL or copy credentials from it. Only reuse paging values on the original edge.
function continuation(paging: Paging): Record<string, string> {
  if (paging.cursors?.after) return { after: paging.cursors.after };
  const next = new URL(paging.next!, GRAPH);
  const params: Record<string, string> = {};
  for (const key of ["after", "until", "__paging_token", "offset"]) {
    const value = next.searchParams.get(key);
    if (value) params[key] = value;
  }
  return params;
}

/** Bound each read and tell the caller when a result is only a sample. */
export async function graphList<T>(
  cfg: FacebookConfig,
  path: string,
  token: string,
  params: Record<string, string>,
  maxRows: number,
  key: (item: T) => string,
  maxRequests = 5,
): Promise<{ rows: T[]; hasMore: boolean }> {
  const rows: T[] = [];
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: Record<string, string> = {};
  for (let turn = 0; turn < maxRequests; turn++) {
    const page = await graph<{ data?: T[]; paging?: Paging }>(cfg, path, token, {
      ...params, limit: String(Math.min(25, maxRows)), ...cursor,
    });
    if (!Array.isArray(page.data)) throw new FacebookError("unavailable");
    for (const item of page.data) {
      const id = key(item);
      if (typeof id !== "string" || !id) throw new FacebookError("unavailable");
      if (ids.has(id)) continue;
      if (rows.length === maxRows) return { rows, hasMore: true };
      ids.add(id);
      rows.push(item);
    }
    if (!page.paging?.next) return { rows, hasMore: false };
    if (rows.length === maxRows) break;
    cursor = continuation(page.paging);
    const fingerprint = JSON.stringify(cursor);
    if (!Object.keys(cursor).length || cursors.has(fingerprint)) break;
    cursors.add(fingerprint);
  }
  return { rows, hasMore: true };
}

export function boundedLimit(value: number | undefined, fallback: number, maximum: number): number {
  return value !== undefined && Number.isFinite(value)
    ? Math.min(maximum, Math.max(1, Math.trunc(value)))
    : fallback;
}
