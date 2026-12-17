import { createHash, randomBytes } from "node:crypto";
import { createAdminClient } from "../supabase/server";
import { isValidCalendarRange, isValidCalendarTime } from "./calendarTime";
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
  // Users can grant send-only access without granting draft management.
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
  const data = (await res.json().catch(() => null)) as TokenResponse | null;
  if (!data || typeof data !== "object" || Array.isArray(data)) return { error: "invalid_response" };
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
  capabilities: GoogleCapabilities;
}

export interface GoogleCapabilities {
  readEmail: boolean;
  draftEmail: boolean;
  sendEmail: boolean;
  readCalendar: boolean;
  createEvent: boolean;
}

// Google may grant a subset, or a broader, previously granted scope. In particular,
// Gmail's compose scope includes sending. Cece still requires a separate send approval.
export function googleCapabilities(scopes: string[]): GoogleCapabilities {
  const has = (scope: string) => scopes.includes(`https://www.googleapis.com/auth/${scope}`);
  const mail = scopes.includes("https://mail.google.com/") || has("gmail.modify");
  const draftEmail = mail || has("gmail.compose");
  const createEvent = has("calendar") || has("calendar.events") || has("calendar.events.owned");
  return {
    readEmail: mail || has("gmail.readonly"),
    draftEmail,
    sendEmail: draftEmail || has("gmail.send"),
    readCalendar: createEvent || has("calendar.readonly") || has("calendar.events.readonly") || has("calendar.events.owned.readonly"),
    createEvent,
  };
}

interface ConnectionRow {
  id: string;
  account_email: string | null;
  scopes: string[];
  refresh_token_enc: string;
  access_token_enc: string | null;
  access_token_expires_at: string | null;
  status: "active" | "expired";
  updated_at: string;
  metadata: { sent?: { day?: string; count?: number }; [key: string]: unknown };
}

async function readConnection(userId: string, tenantId: string): Promise<ConnectionRow | null> {
  const { data, error } = await admin()
    .from("user_connections")
    .select("id, account_email, scopes, refresh_token_enc, access_token_enc, access_token_expires_at, status, metadata, updated_at")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .eq("provider", "google")
    .maybeSingle();
  if (error) throw new Error(`Could not read the Google connection: ${error.message}`);
  return (data as ConnectionRow | null) ?? null;
}

export async function googleStatus(userId: string, tenantId: string): Promise<GoogleConnectionStatus> {
  const row = await readConnection(userId, tenantId);
  const capabilities = googleCapabilities(row?.status === "active" ? row.scopes : []);
  if (!row) return { connected: false, email: null, status: null, complete: false, capabilities };
  return {
    connected: true,
    email: row.account_email,
    status: row.status,
    complete: Object.values(capabilities).every(Boolean),
    capabilities,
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

export class GoogleOperationError extends Error {
  constructor(readonly reason: "account_changed" | "missing_scope" | "invalid_event" | "invalid_email" | "unconfirmed") {
    super(reason);
  }
}

/** Keep the account, grants and bearer together for the entire operation. */
async function authorizeGoogle(userId: string, tenantId: string, operation: keyof GoogleCapabilities, expectedAccount?: string) {
  const cfg = googleConfig();
  if (!cfg || !secretBoxReady()) throw new GoogleNotConnected("not_configured");
  const row = await readConnection(userId, tenantId);
  if (!row) throw new GoogleNotConnected("not_connected");
  if (row.status === "expired") throw new GoogleNotConnected("expired");
  if (expectedAccount !== undefined &&
      (!expectedAccount?.trim() || row.account_email?.trim().toLowerCase() !== expectedAccount.trim().toLowerCase())) {
    throw new GoogleOperationError("account_changed");
  }
  if (!googleCapabilities(row.scopes)[operation]) throw new GoogleOperationError("missing_scope");

  const expiresAt = row.access_token_expires_at ? Date.parse(row.access_token_expires_at) : 0;
  const cached = row.access_token_enc ? openSecret(row.access_token_enc) : null;
  if (cached && expiresAt - Date.now() > 60_000) return { token: cached, row };

  const refresh = openSecret(row.refresh_token_enc);
  if (!refresh) throw new GoogleNotConnected("expired");
  const tokens = await tokenRequest({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refresh,
    grant_type: "refresh_token",
  });
  if (tokens.error || !tokens.access_token?.trim()) {
    if (tokens.error === "invalid_grant") {
      await admin().from("user_connections")
        .update({ status: "expired", access_token_enc: null })
        .eq("id", row.id).eq("updated_at", row.updated_at);
      throw new GoogleNotConnected("expired");
    }
    throw new Error("Google token refresh failed.");
  }

  // Don't let a slow refresh overwrite a newly reconnected account.
  const scopes = tokens.scope === undefined ? row.scopes : tokens.scope.split(/\s+/).filter(Boolean);
  const { data, error } = await admin().from("user_connections")
    .update({
      access_token_enc: sealSecret(tokens.access_token),
      access_token_expires_at: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000).toISOString(),
      scopes,
    })
    .eq("id", row.id).eq("updated_at", row.updated_at).select("updated_at").maybeSingle();
  if (error) throw new Error("Could not save the refreshed Google connection.");
  if (!data) {
    // A parallel read may have refreshed this same account first. Only reuse its
    // saved bearer if the installation, account and permission still match.
    const current = await readConnection(userId, tenantId);
    if (!current || current.id !== row.id || current.status !== "active" ||
        current.refresh_token_enc !== row.refresh_token_enc || current.account_email !== row.account_email) {
      throw new GoogleOperationError("account_changed");
    }
    if (!googleCapabilities(current.scopes)[operation]) throw new GoogleOperationError("missing_scope");
    const token = current.access_token_enc && openSecret(current.access_token_enc);
    if (!token || !(Date.parse(current.access_token_expires_at ?? "") > Date.now())) {
      throw new GoogleNotConnected("expired");
    }
    return { token, row: current };
  }
  if (!googleCapabilities(scopes)[operation]) throw new GoogleOperationError("missing_scope");
  return { token: tokens.access_token, row: { ...row, updated_at: data.updated_at, scopes } };
}

class GoogleRequestError extends Error {
  constructor(readonly status: number) {
    // Google's error body may contain the email, query or event itself.
    super(`Google request failed (${status}).`);
  }
}

async function googleFetch<T>(token: string, url: string, body?: object): Promise<T> {
  const writing = body !== undefined;
  const res = await fetch(url, {
    method: writing ? "POST" : "GET",
    body: writing ? JSON.stringify(body) : undefined,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
    redirect: "error",
  }).catch(() => {
    if (writing) throw new GoogleOperationError("unconfirmed");
    throw new Error("Could not reach Google.");
  });
  if (res.status === 401) throw new GoogleNotConnected("expired");
  if (res.status === 403) {
    const detail = await res.json().catch(() => null);
    if (detail?.error?.errors?.some?.((issue: { reason?: string }) => issue.reason === "insufficientPermissions") ||
        detail?.error?.details?.some?.((issue: { reason?: string }) => issue.reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT")) {
      throw new GoogleOperationError("missing_scope");
    }
  }
  if (writing && (res.status === 408 || res.status >= 500)) throw new GoogleOperationError("unconfirmed");
  if (!res.ok) throw new GoogleRequestError(res.status);
  const result = await res.json().catch(() => null);
  if (!result || typeof result !== "object" || Array.isArray(result) || result.error) {
    if (writing) throw new GoogleOperationError("unconfirmed");
    throw new Error("Invalid Google response.");
  }
  return result as T;
}

function confirmedId(id: unknown): string {
  if (typeof id !== "string" || !id.trim() || /\s/.test(id)) throw new GoogleOperationError("unconfirmed");
  return id;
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
  const start = e.start?.dateTime ?? e.start?.date;
  const end = e.end?.dateTime ?? e.end?.date;
  if (!e.id?.trim() || !isValidCalendarTime(start) || !isValidCalendarTime(end) ||
      (start.length === 10) !== (end.length === 10) || Date.parse(start) >= Date.parse(end)) {
    throw new Error("Invalid Google Calendar event.");
  }
  return {
    id: e.id,
    title: (e.summary ?? "(no title)").slice(0, 200),
    start,
    end,
    allDay: start.length === 10,
    location: e.location?.slice(0, 200) ?? null,
    attendees: (e.attendees ?? []).map((a) => a.displayName ?? a.email ?? "").filter(Boolean).slice(0, 10),
    link: e.htmlLink && /^https:\/\/(?:www|calendar)\.google\.com\//i.test(e.htmlLink) ? e.htmlLink : null,
  };
}

export async function listCalendarEvents(
  userId: string,
  tenantId: string,
  opts: { from: string; to: string; query?: string; max?: number; onTruncated?: () => void },
): Promise<CalendarEventSummary[]> {
  if (!isValidCalendarTime(opts.from) || !isValidCalendarTime(opts.to) ||
      opts.from.length === 10 || opts.to.length === 10 || Date.parse(opts.from) >= Date.parse(opts.to)) {
    throw new GoogleOperationError("invalid_event");
  }
  const { token } = await authorizeGoogle(userId, tenantId, "readCalendar");
  const limit = Math.min(Math.max(opts.max ?? 15, 1), 25);
  const params = new URLSearchParams({
    timeMin: new Date(opts.from).toISOString(),
    timeMax: new Date(opts.to).toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: String(limit),
  });
  if (opts.query) params.set("q", opts.query.slice(0, 120));
  const events: CalendarEventSummary[] = [];
  // Calendar can return a short (even empty) page with a continuation token.
  for (let page = 0; page < 3; page++) {
    const data = await googleFetch<{ items?: RawEvent[]; nextPageToken?: string }>(token, `${CALENDAR}/events?${params}`);
    if (!Array.isArray(data.items)) throw new Error("Invalid Google Calendar response.");
    events.push(...data.items.map(summarizeEvent));
    if (!data.nextPageToken) return events;
    if (events.length >= limit) break;
    params.set("pageToken", data.nextPageToken);
    params.set("maxResults", String(limit - events.length));
  }
  opts.onTruncated?.();
  return events;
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

const EMAIL_ADDRESS = /^[^@\s,;<>\x00-\x1f\x7f]+@[^@\s,;<>\x00-\x1f\x7f]+\.[^@\s,;<>\x00-\x1f\x7f]+$/;

export async function createCalendarEvent(
  userId: string, tenantId: string, ev: NewCalendarEvent, expectedAccount?: string,
): Promise<CalendarEventSummary> {
  if (!ev.title.trim() || !isValidCalendarRange(ev.start, ev.end, ev.timeZone) ||
      ev.attendees?.some((email) => !EMAIL_ADDRESS.test(email))) {
    throw new GoogleOperationError("invalid_event");
  }
  const allDay = ev.start.length === 10;
  const when = (value: string) => allDay ? { date: value } : {
    dateTime: value.replace(/(T\d{2}:\d{2})(Z|[+-])/, "$1:00$2"),
    timeZone: ev.timeZone,
  };
  const { token } = await authorizeGoogle(userId, tenantId, "createEvent", expectedAccount);
  const created = await googleFetch<RawEvent>(token, `${CALENDAR}/events`, {
    summary: ev.title,
    description: ev.description,
    location: ev.location,
    start: when(ev.start),
    end: when(ev.end),
    attendees: ev.attendees?.map((email) => ({ email })),
  });
  try {
    confirmedId(created.id);
    const event = summarizeEvent(created);
    if (event.allDay === allDay && Date.parse(event.start) === Date.parse(ev.start) && Date.parse(event.end) === Date.parse(ev.end)) {
      return event;
    }
  } catch {
    // The request may already have added the event. Don't suggest another insert.
  }
  throw new GoogleOperationError("unconfirmed");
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
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: RawPart[];
}

function header(msg: RawMessage, name: string): string {
  return msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function decodeEntities(text: string): string {
  return text.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

const MESSAGE_ID = /^[A-Za-z0-9_-]{1,128}$/;

function emailSummary(msg: RawMessage, expectedId: string): EmailSummary {
  if (msg.id !== expectedId || !msg.payload || typeof msg.payload !== "object") throw new Error("Invalid Gmail response.");
  return {
    id: msg.id,
    from: header(msg, "From").slice(0, 200),
    subject: header(msg, "Subject").slice(0, 200) || "(no subject)",
    date: header(msg, "Date").slice(0, 60),
    snippet: decodeEntities(msg.snippet ?? "").slice(0, 240),
    unread: (msg.labelIds ?? []).includes("UNREAD"),
  };
}

export async function searchEmail(userId: string, tenantId: string, query: string, max = 8): Promise<EmailSummary[]> {
  const params = new URLSearchParams({ q: query.slice(0, 200), maxResults: String(Math.min(Math.max(max, 1), 10)) });
  const { token } = await authorizeGoogle(userId, tenantId, "readEmail");
  const list = await googleFetch<{ messages?: Array<{ id: string }>; resultSizeEstimate?: number }>(token, `${GMAIL}/messages?${params}`);
  if (!list.messages && list.resultSizeEstimate !== 0) throw new Error("Invalid Gmail search response.");
  const ids = (list.messages ?? []).map((m) => m.id);
  const messages = await Promise.all(ids.map(async (id) => {
    if (typeof id !== "string" || !MESSAGE_ID.test(id)) throw new Error("Invalid Gmail message identifier.");
    try {
      const msg = await googleFetch<RawMessage>(
        token, `${GMAIL}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
      );
      return emailSummary(msg, id);
    } catch (error) {
      // A message deleted between list and get shouldn't hide the remaining matches.
      if (error instanceof GoogleRequestError && error.status === 404) return null;
      throw error;
    }
  }));
  return messages.filter((message): message is EmailSummary => message !== null);
}

/** Inspect only the main message. Skip attached text files and forwarded messages. */
function bodyPart(part: RawPart, mimeType: string): RawPart | undefined {
  if (part.filename || part.headers?.some((h) =>
    h.name.toLowerCase() === "content-disposition" && /^\s*attachment\b/i.test(h.value))) return;
  const type = part.mimeType?.toLowerCase();
  if (type === mimeType && (part.body?.data || part.body?.attachmentId)) return part;
  if (type?.startsWith("message/")) return;
  for (const child of part.parts ?? []) {
    const match = bodyPart(child, mimeType);
    if (match) return match;
  }
}

async function messageBody(token: string, id: string, payload: RawPart): Promise<string> {
  const part = bodyPart(payload, "text/plain") ?? bodyPart(payload, "text/html");
  let data = part?.body?.data;
  const attachmentId = part?.body?.attachmentId;
  // Some inline MIME bodies are stored separately, even when they aren't attachments.
  if (!data && attachmentId && /^[\w-]+$/.test(attachmentId) && (part?.body?.size ?? 0) <= 1_000_000) {
    const body = await googleFetch<{ data?: string }>(token, `${GMAIL}/messages/${id}/attachments/${attachmentId}`);
    data = body.data;
  }
  if (!data) return "";
  let text = Buffer.from(data, "base64url").toString("utf8");
  if (part?.mimeType?.toLowerCase() === "text/html") {
    text = decodeEntities(text.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " "));
  }
  return text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 5000);
}

export async function readEmail(userId: string, tenantId: string, id: string): Promise<EmailSummary & { body: string }> {
  if (!MESSAGE_ID.test(id)) throw new GoogleOperationError("invalid_email");
  const { token } = await authorizeGoogle(userId, tenantId, "readEmail");
  const msg = await googleFetch<RawMessage>(token, `${GMAIL}/messages/${id}?format=full`);
  const summary = emailSummary(msg, id);
  const body = await messageBody(token, id, msg.payload!);
  return { ...summary, body };
}

/** Fold long UTF-8 subjects between encoded words, never inside a multibyte character. */
function headerValue(value: string): string {
  const flat = value.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7e]*$/.test(flat)) return flat;
  const words: string[] = [];
  let word = "";
  for (const char of flat) {
    if (Buffer.byteLength(word + char) > 45) {
      words.push(word);
      word = "";
    }
    word += char;
  }
  words.push(word);
  return words.map((s) => `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`).join("\r\n ");
}

function rawMessage(draft: { to?: string; subject: string; body: string }, sending: boolean): string {
  const { to } = draft;
  if ((sending && !to) || (to && !EMAIL_ADDRESS.test(to)) || !draft.body.trim()) {
    throw new GoogleOperationError("invalid_email");
  }
  const raw = [
    ...(to ? [`To: ${to}`] : []),
    `Subject: ${headerValue(draft.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(draft.body, "utf8").toString("base64").replace(/.{76}(?=.)/g, "$&\r\n"),
  ].join("\r\n");
  return Buffer.from(raw, "utf8").toString("base64url");
}

export class SendLimitReached extends Error {
  constructor() {
    super("send_limit");
  }
}

/**
 * Reserve before contacting Gmail. The database updates updated_at on each change,
 * so concurrent approvals cannot both consume the same final slot. A timed-out send
 * might have been accepted by Gmail and must continue to count against the limit.
 */
async function reserveSend(userId: string, tenantId: string, dailyLimit: number, expectedAccount?: string) {
  if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 1) throw new SendLimitReached();
  const today = new Date().toISOString().slice(0, 10);
  for (let attempt = 0; attempt < 3; attempt++) {
    const auth = await authorizeGoogle(userId, tenantId, "sendEmail", expectedAccount);
    const { id, metadata, updated_at } = auth.row;
    const count = metadata?.sent?.day === today ? metadata.sent.count ?? 0 : 0;
    if (!Number.isSafeInteger(count) || count < 0 || count >= dailyLimit) throw new SendLimitReached();
    const { data, error } = await admin().from("user_connections")
      .update({ metadata: { ...metadata, sent: { day: today, count: count + 1 } } })
      .eq("id", id).eq("updated_at", updated_at).select("id").maybeSingle();
    if (error) throw new Error("Could not reserve the daily Gmail allowance.");
    if (data?.id === id) return auth;
  }
  throw new Error("Another action changed the Gmail allowance.");
}

function mailLink(row: ConnectionRow, fragment: string) {
  const account = row.account_email ? `?authuser=${encodeURIComponent(row.account_email)}` : "";
  return `https://mail.google.com/mail/${account}#${fragment}`;
}

export async function sendGmail(
  userId: string,
  tenantId: string,
  email: { to: string; subject: string; body: string },
  dailyLimit: number,
  expectedAccount?: string,
): Promise<{ id: string; link: string }> {
  const raw = rawMessage(email, true);
  const { token, row } = await reserveSend(userId, tenantId, dailyLimit, expectedAccount);
  const sent = await googleFetch<{ id?: string; threadId?: string }>(token, `${GMAIL}/messages/send`, { raw });
  const id = confirmedId(sent.id);
  const thread = typeof sent.threadId === "string" && MESSAGE_ID.test(sent.threadId) ? sent.threadId : id;
  return { id, link: mailLink(row, `sent/${encodeURIComponent(thread)}`) };
}

export async function createGmailDraft(
  userId: string,
  tenantId: string,
  draft: { to?: string; subject: string; body: string },
  expectedAccount?: string,
): Promise<{ id: string; link: string }> {
  const raw = rawMessage(draft, false);
  const { token, row } = await authorizeGoogle(userId, tenantId, "draftEmail", expectedAccount);
  const created = await googleFetch<{ id?: string; message?: { id?: string } }>(token, `${GMAIL}/drafts`, { message: { raw } });
  const id = confirmedId(created.id);
  const message = created.message?.id;
  const target = message && MESSAGE_ID.test(message) ? `drafts?compose=${message}` : "drafts";
  return { id, link: mailLink(row, target) };
}

/** Server-only. Use the existing Google grant for the caller's primary calendar. */
export async function boardGoogleGrant(user:string,tenant:string){
  const {token,row}=await authorizeGoogle(user,tenant,"createEvent");
  if(!row.account_email)throw Error("Missing calendar identity");
  return {token,account:row.account_email.toLowerCase()};
}
