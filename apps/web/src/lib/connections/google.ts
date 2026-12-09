import { createHash, randomBytes } from "node:crypto";
import { createAdminClient } from "../supabase/server";
import { openSecret, sealSecret, secretBoxReady } from "./secretBox";

/**
 * A person's Google account, connected inside one workspace so Cece can read their calendar and
 * email when they ask, and add an event or a Gmail draft when they approve it on a card.
 *
 * Google's user data policy does not allow this data to be used to train AI models. The
 * workspace's normal OpenAI key may belong to an organization that shares traffic with OpenAI
 * for free tokens, so turns for someone with Google connected use OPENAI_PRIVATE_API_KEY, from a
 * project with sharing turned off. Without that key, Google cannot be connected.
 */

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  // Sending on its own needs its own permission; drafts and reading work without it.
  "https://www.googleapis.com/auth/gmail.send",
] as const;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/primary";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const TIMEOUT_MS = 8000;

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** The OpenAI key for turns that may carry Google data: from a project that does not share traffic. */
export function privateOpenAiKey(): string | null {
  return process.env.OPENAI_PRIVATE_API_KEY?.trim() || null;
}

/** What is missing before Google can be connected, for the Connections drawer to say. */
export function googleSetupMissing(): string[] {
  const missing: string[] = [];
  if (!googleConfig()) missing.push("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
  if (!secretBoxReady()) missing.push("INTEGRATIONS_ENCRYPTION_KEY");
  if (!privateOpenAiKey()) missing.push("OPENAI_PRIVATE_API_KEY");
  return missing;
}

/** A PKCE verifier and its challenge, and a random state, for one sign-in. */
export function newOAuthAttempt(): { state: string; verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return {
    state: randomBytes(24).toString("base64url"),
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
}

export function googleAuthUrl(cfg: GoogleConfig, redirectUri: string, state: string, challenge: string, hint?: string): string {
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    // Asked every time, so Google always returns a refresh token.
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  if (hint) params.set("login_hint", hint);
  return `${AUTH_URL}?${params.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
  error?: string;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok && !data.error) data.error = `http_${res.status}`;
  return data;
}

/** The email in an ID token that came straight from Google's token endpoint over TLS. */
function emailFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown };
    return typeof claims.email === "string" ? claims.email.slice(0, 320) : null;
  } catch {
    return null;
  }
}

function admin() {
  const client = createAdminClient();
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed for connections.");
  return client;
}

export interface GoogleConnectionStatus {
  connected: boolean;
  email: string | null;
  status: "active" | "expired" | null;
  /** True when every Google permission Cece uses was granted. */
  complete: boolean;
}

interface ConnectionRow {
  id: string;
  account_email: string | null;
  scopes: string[];
  refresh_token_enc: string;
  access_token_enc: string | null;
  access_token_expires_at: string | null;
  status: "active" | "expired";
}

async function readConnection(userId: string, tenantId: string): Promise<ConnectionRow | null> {
  const { data, error } = await admin()
    .from("user_connections")
    .select("id, account_email, scopes, refresh_token_enc, access_token_enc, access_token_expires_at, status")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .eq("provider", "google")
    .maybeSingle();
  if (error) throw new Error(`Could not read the Google connection: ${error.message}`);
  return (data as ConnectionRow | null) ?? null;
}

export async function googleStatus(userId: string, tenantId: string): Promise<GoogleConnectionStatus> {
  const row = await readConnection(userId, tenantId);
  if (!row) return { connected: false, email: null, status: null, complete: false };
  return {
    connected: true,
    email: row.account_email,
    status: row.status,
    complete: GOOGLE_SCOPES.every((s) => s === "openid" || s === "email" || row.scopes.includes(s)),
  };
}

/** Finishes a sign-in: swaps the code for tokens and stores them, sealed. */
export async function completeGoogleConnection(input: {
  cfg: GoogleConfig;
  code: string;
  verifier: string;
  redirectUri: string;
  userId: string;
  tenantId: string;
}): Promise<{ ok: true; email: string | null } | { ok: false; reason: string }> {
  const tokens = await tokenRequest({
    code: input.code,
    client_id: input.cfg.clientId,
    client_secret: input.cfg.clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
    code_verifier: input.verifier,
  });
  if (tokens.error || !tokens.access_token) return { ok: false, reason: tokens.error ?? "no_token" };
  if (!tokens.refresh_token) return { ok: false, reason: "no_refresh_token" };
  const email = emailFromIdToken(tokens.id_token);
  const { error } = await admin()
    .from("user_connections")
    .upsert(
      {
        user_id: input.userId,
        tenant_id: input.tenantId,
        provider: "google",
        account_email: email,
        scopes: (tokens.scope ?? "").split(/\s+/).filter(Boolean),
        refresh_token_enc: sealSecret(tokens.refresh_token),
        access_token_enc: sealSecret(tokens.access_token),
        access_token_expires_at: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000).toISOString(),
        status: "active",
      },
      { onConflict: "user_id,tenant_id,provider" },
    );
  if (error) return { ok: false, reason: "store_failed" };
  return { ok: true, email };
}

/** Removes the connection and asks Google to forget the app's access too. */
export async function disconnectGoogle(userId: string, tenantId: string): Promise<void> {
  const row = await readConnection(userId, tenantId);
  if (!row) return;
  const refresh = openSecret(row.refresh_token_enc);
  if (refresh) {
    await fetch(REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refresh }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => undefined);
  }
  const { error } = await admin().from("user_connections").delete().eq("id", row.id);
  if (error) throw new Error(`Could not remove the Google connection: ${error.message}`);
}

export class GoogleNotConnected extends Error {
  constructor(readonly reason: "not_connected" | "expired" | "not_configured") {
    super(reason);
  }
}

/** A working access token, refreshed when it is about to expire. */
async function accessToken(userId: string, tenantId: string): Promise<string> {
  const cfg = googleConfig();
  if (!cfg || !secretBoxReady()) throw new GoogleNotConnected("not_configured");
  const row = await readConnection(userId, tenantId);
  if (!row) throw new GoogleNotConnected("not_connected");
  if (row.status === "expired") throw new GoogleNotConnected("expired");

  const expiresAt = row.access_token_expires_at ? Date.parse(row.access_token_expires_at) : 0;
  const cached = row.access_token_enc ? openSecret(row.access_token_enc) : null;
  if (cached && expiresAt - Date.now() > 60_000) return cached;

  const refresh = openSecret(row.refresh_token_enc);
  if (!refresh) throw new GoogleNotConnected("expired");
  const tokens = await tokenRequest({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refresh,
    grant_type: "refresh_token",
  });
  if (!tokens.access_token) {
    // Revoked at Google, or the password changed: the person has to connect again.
    if (tokens.error === "invalid_grant") {
      await admin().from("user_connections").update({ status: "expired", access_token_enc: null }).eq("id", row.id);
      throw new GoogleNotConnected("expired");
    }
    throw new Error(`Google token refresh failed: ${tokens.error ?? "unknown"}`);
  }
  await admin()
    .from("user_connections")
    .update({
      access_token_enc: sealSecret(tokens.access_token),
      access_token_expires_at: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000).toISOString(),
    })
    .eq("id", row.id);
  return tokens.access_token;
}

async function googleFetch<T>(userId: string, tenantId: string, url: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken(userId, tenantId);
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 401) throw new GoogleNotConnected("expired");
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Google answered ${res.status}: ${detail.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

// ---------- Calendar ----------

export interface CalendarEventSummary {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  attendees: string[];
  link: string | null;
}

interface RawEvent {
  id: string;
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
  attendees?: Array<{ email?: string; displayName?: string }>;
  htmlLink?: string;
}

function summarizeEvent(e: RawEvent): CalendarEventSummary {
  return {
    id: e.id,
    title: (e.summary ?? "(no title)").slice(0, 200),
    start: e.start?.dateTime ?? e.start?.date ?? "",
    end: e.end?.dateTime ?? e.end?.date ?? "",
    allDay: Boolean(e.start?.date && !e.start?.dateTime),
    location: e.location?.slice(0, 200) ?? null,
    attendees: (e.attendees ?? []).map((a) => a.displayName ?? a.email ?? "").filter(Boolean).slice(0, 10),
    link: e.htmlLink ?? null,
  };
}

export async function listCalendarEvents(
  userId: string,
  tenantId: string,
  opts: { from: string; to: string; query?: string; max?: number },
): Promise<CalendarEventSummary[]> {
  const params = new URLSearchParams({
    timeMin: opts.from,
    timeMax: opts.to,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: String(Math.min(Math.max(opts.max ?? 15, 1), 25)),
  });
  if (opts.query) params.set("q", opts.query.slice(0, 120));
  const data = await googleFetch<{ items?: RawEvent[] }>(userId, tenantId, `${CALENDAR}/events?${params.toString()}`);
  return (data.items ?? []).map(summarizeEvent);
}

export interface NewCalendarEvent {
  title: string;
  start: string;
  end: string;
  timeZone: string;
  description?: string;
  location?: string;
  attendees?: string[];
}

export async function createCalendarEvent(userId: string, tenantId: string, ev: NewCalendarEvent): Promise<CalendarEventSummary> {
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(ev.start);
  const when = (value: string) => (allDay ? { date: value } : { dateTime: value, timeZone: ev.timeZone });
  const created = await googleFetch<RawEvent>(userId, tenantId, `${CALENDAR}/events`, {
    method: "POST",
    body: JSON.stringify({
      summary: ev.title,
      description: ev.description,
      location: ev.location,
      start: when(ev.start),
      end: when(ev.end),
      attendees: ev.attendees?.map((email) => ({ email })),
    }),
  });
  return summarizeEvent(created);
}

// ---------- Gmail ----------

export interface EmailSummary {
  id: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
}

interface RawMessage {
  id: string;
  snippet?: string;
  labelIds?: string[];
  payload?: RawPart;
}

interface RawPart {
  mimeType?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { data?: string };
  parts?: RawPart[];
}

function header(msg: RawMessage, name: string): string {
  return msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function decodeEntities(text: string): string {
  return text.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

export async function searchEmail(userId: string, tenantId: string, query: string, max = 8): Promise<EmailSummary[]> {
  const params = new URLSearchParams({ q: query.slice(0, 200), maxResults: String(Math.min(Math.max(max, 1), 10)) });
  const list = await googleFetch<{ messages?: Array<{ id: string }> }>(userId, tenantId, `${GMAIL}/messages?${params.toString()}`);
  const ids = (list.messages ?? []).map((m) => m.id);
  const messages = await Promise.all(
    ids.map((id) =>
      googleFetch<RawMessage>(
        userId,
        tenantId,
        `${GMAIL}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
      ),
    ),
  );
  return messages.map((m) => ({
    id: m.id,
    from: header(m, "From").slice(0, 200),
    subject: header(m, "Subject").slice(0, 200) || "(no subject)",
    date: header(m, "Date").slice(0, 60),
    snippet: decodeEntities(m.snippet ?? "").slice(0, 240),
    unread: (m.labelIds ?? []).includes("UNREAD"),
  }));
}

function plainText(part: RawPart | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) {
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  }
  for (const child of part.parts ?? []) {
    const text = plainText(child);
    if (text) return text;
  }
  if (part.mimeType === "text/html" && part.body?.data) {
    return Buffer.from(part.body.data, "base64url")
      .toString("utf8")
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, " ");
  }
  return "";
}

export async function readEmail(userId: string, tenantId: string, id: string): Promise<EmailSummary & { body: string }> {
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) throw new Error("That is not an email id.");
  const msg = await googleFetch<RawMessage>(userId, tenantId, `${GMAIL}/messages/${id}?format=full`);
  const body = decodeEntities(plainText(msg.payload))
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 5000);
  return {
    id: msg.id,
    from: header(msg, "From").slice(0, 200),
    subject: header(msg, "Subject").slice(0, 200) || "(no subject)",
    date: header(msg, "Date").slice(0, 60),
    snippet: decodeEntities(msg.snippet ?? "").slice(0, 240),
    unread: (msg.labelIds ?? []).includes("UNREAD"),
    body,
  };
}

/** A header value that is safe to put in a raw message: no line breaks, non-ASCII encoded. */
function headerValue(value: string): string {
  const flat = value.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(flat) ? flat : `=?UTF-8?B?${Buffer.from(flat, "utf8").toString("base64")}?=`;
}

/** The raw RFC 2822 message Gmail takes, base64url. */
function rawMessage(draft: { to?: string; subject: string; body: string }): string {
  const to = draft.to && /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(draft.to) ? draft.to : "";
  const raw = [
    ...(to ? [`To: ${to}`] : []),
    `Subject: ${headerValue(draft.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(draft.body, "utf8").toString("base64"),
  ].join("\r\n");
  return Buffer.from(raw, "utf8").toString("base64url");
}

export class SendLimitReached extends Error {
  constructor() {
    super("send_limit");
  }
}

/**
 * Sends an email from the person's Gmail. Counted per day on their connection, so a runaway
 * conversation cannot send more than `dailyLimit` emails.
 */
export async function sendGmail(
  userId: string,
  tenantId: string,
  email: { to: string; subject: string; body: string },
  dailyLimit: number,
): Promise<{ id: string; link: string }> {
  const row = await admin()
    .from("user_connections")
    .select("id, metadata")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .eq("provider", "google")
    .maybeSingle();
  if (!row.data) throw new GoogleNotConnected("not_connected");
  const metadata = ((row.data as { metadata?: Record<string, unknown> }).metadata ?? {}) as {
    sent?: { day?: string; count?: number };
  };
  const today = new Date().toISOString().slice(0, 10);
  const sentToday = metadata.sent?.day === today ? (metadata.sent.count ?? 0) : 0;
  if (sentToday >= dailyLimit) throw new SendLimitReached();

  const sent = await googleFetch<{ id: string; threadId?: string }>(userId, tenantId, `${GMAIL}/messages/send`, {
    method: "POST",
    body: JSON.stringify({ raw: rawMessage(email) }),
  });
  await admin()
    .from("user_connections")
    .update({ metadata: { ...metadata, sent: { day: today, count: sentToday + 1 } } })
    .eq("id", (row.data as { id: string }).id);
  return { id: sent.id, link: `https://mail.google.com/mail/u/0/#sent/${sent.threadId ?? sent.id}` };
}

export async function createGmailDraft(
  userId: string,
  tenantId: string,
  draft: { to?: string; subject: string; body: string },
): Promise<{ id: string; link: string }> {
  const created = await googleFetch<{ id: string; message?: { id: string } }>(userId, tenantId, `${GMAIL}/drafts`, {
    method: "POST",
    body: JSON.stringify({ message: { raw: rawMessage(draft) } }),
  });
  return { id: created.id, link: `https://mail.google.com/mail/u/0/#drafts?compose=${created.message?.id ?? ""}` };
}
