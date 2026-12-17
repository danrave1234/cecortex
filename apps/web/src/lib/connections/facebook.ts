import { randomBytes } from "node:crypto";
import { boundedLimit, FacebookError, graph, graphList, GRAPH, GRAPH_VERSION, TIMEOUT_MS } from "./facebookGraph";
import { createAdminClient } from "../supabase/server";
import { privateOpenAiKey } from "./google";
import { openSecret, sealSecret, secretBoxReady } from "./secretBox";

/**
 * A person's Facebook Pages, connected inside one workspace so Cece can read their posts,
 * comments and post stats when they ask (for example, why a post went viral). Read only.
 *
 * Meta's Platform Terms limit what Platform Data may be used for, so like Google, turns for
 * someone with a Page connected use OPENAI_PRIVATE_API_KEY (a project that shares nothing).
 */

export { GRAPH_VERSION };

/** Read-only Page permissions: the Page list, posts and their engagement, comments, and stats. */
export const FACEBOOK_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_read_user_content", "read_insights"] as const;

const MESSENGER_ACCESS = ["pages_read_engagement", "pages_messaging", "pages_manage_metadata"] as const;
const MESSAGING_TASKS = new Set(["MESSAGING", "PROFILE_PLUS_MESSAGING", "PAGES_MESSAGING"]);
export const FACEBOOK_MESSENGER_SCOPES = [...new Set([...FACEBOOK_SCOPES, ...MESSENGER_ACCESS])];

export interface FacebookConfig {
  appId: string;
  appSecret: string;
}

export function facebookConfig(): FacebookConfig | null {
  const appId = process.env.FACEBOOK_APP_ID?.trim();
  const appSecret = process.env.FACEBOOK_APP_SECRET?.trim();
  return appId && appSecret ? { appId, appSecret } : null;
}

export function facebookSetupMissing(): string[] {
  const missing: string[] = [];
  if (!facebookConfig()) missing.push("FACEBOOK_APP_ID and FACEBOOK_APP_SECRET");
  if (!secretBoxReady()) missing.push("INTEGRATIONS_ENCRYPTION_KEY");
  if (!privateOpenAiKey()) missing.push("OPENAI_PRIVATE_API_KEY");
  return missing;
}

export function facebookMessengerSetupMissing(): string[] {
  const missing = facebookSetupMissing();
  const pagesConfig = process.env.FACEBOOK_LOGIN_CONFIG_ID?.trim();
  const messengerConfig = process.env.FACEBOOK_MESSENGER_LOGIN_CONFIG_ID?.trim();
  if (pagesConfig && (!messengerConfig || messengerConfig === pagesConfig)) {
    missing.push("FACEBOOK_MESSENGER_LOGIN_CONFIG_ID");
  }
  return missing;
}

export function newFacebookState(): string {
  return randomBytes(24).toString("base64url");
}

export function facebookAuthUrl(cfg: FacebookConfig, redirectUri: string, state: string, messenger = false): string {
  // An app built for Facebook Login for Business asks for its permissions through a saved
  // configuration in the Meta dashboard, not a scope list.
  const configId = messenger
    ? process.env.FACEBOOK_MESSENGER_LOGIN_CONFIG_ID?.trim()
    : process.env.FACEBOOK_LOGIN_CONFIG_ID?.trim();
  const scopes = messenger ? FACEBOOK_MESSENGER_SCOPES : FACEBOOK_SCOPES;
  const params = new URLSearchParams({
    client_id: cfg.appId,
    redirect_uri: redirectUri,
    state,
    response_type: "code",
    ...(configId
      ? { config_id: configId, override_default_response_type: "true" }
      : { scope: scopes.join(","), auth_type: "rerequest" }),
  });
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
}

function admin() {
  const client = createAdminClient();
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed for connections.");
  return client;
}

interface StoredPage {
  id: string;
  name: string;
  token_enc: string;
  /** Set only after an explicit Messenger opt-in and a Page messaging task check. */
  messenger?: boolean;
}

interface FacebookRow {
  id: string;
  updated_at: string;
  scopes: string[];
  refresh_token_enc: string;
  status: "active" | "expired";
  metadata: { pages?: StoredPage[]; name?: string } | null;
}

async function readFacebook(userId: string, tenantId: string): Promise<FacebookRow | null> {
  const { data, error } = await admin()
    .from("user_connections")
    .select("id, updated_at, scopes, refresh_token_enc, status, metadata")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .eq("provider", "facebook")
    .maybeSingle();
  if (error) throw new FacebookError("unavailable");
  return (data as FacebookRow | null) ?? null;
}

export interface FacebookConnectionStatus {
  connected: boolean;
  name: string | null;
  status: "active" | "expired" | null;
  pages: Array<{ id: string; name: string; messengerAvailable: boolean }>;
  messengerAvailable: boolean;
  /** True when every permission Cece uses was granted. */
  complete: boolean;
}

function canReadMessenger(row: FacebookRow, page: StoredPage): boolean {
  return row.status === "active" && page.messenger === true && MESSENGER_ACCESS.every((s) => row.scopes.includes(s));
}

export async function facebookStatus(userId: string, tenantId: string): Promise<FacebookConnectionStatus> {
  const row = await readFacebook(userId, tenantId);
  if (!row) return { connected: false, name: null, status: null, pages: [], complete: false, messengerAvailable: false };
  const pages = (row.metadata?.pages ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    messengerAvailable: canReadMessenger(row, p),
  }));
  return {
    connected: true,
    name: row.metadata?.name ?? null,
    status: row.status,
    pages,
    messengerAvailable: pages.some((p) => p.messengerAvailable),
    complete: FACEBOOK_SCOPES.every((s) => row.scopes.includes(s)),
  };
}

/** Finishes the Facebook sign-in: a long-lived user token, then the Pages it manages with their own tokens. */
export async function completeFacebookConnection(input: {
  cfg: FacebookConfig;
  code: string;
  redirectUri: string;
  userId: string;
  tenantId: string;
  messenger?: boolean;
}): Promise<{ ok: true; pages: number; messengerAvailable: boolean } | { ok: false; reason: string }> {
  const { cfg } = input;
  const exchange = async (params: Record<string, string>): Promise<{ access_token?: string }> => {
    const url = new URL(`${GRAPH}/oauth/access_token`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "error" });
    if (!res.ok) return {};
    return (await res.json().catch(() => ({}))) as { access_token?: string };
  };
  const short = await exchange({
    client_id: cfg.appId,
    client_secret: cfg.appSecret,
    redirect_uri: input.redirectUri,
    code: input.code,
  });
  if (!short.access_token) return { ok: false, reason: "no_token" };
  // A short-lived token lasts about an hour; the long-lived one about sixty days, and the Page
  // tokens read with it do not expire while the person keeps the app.
  const long = await exchange({
    grant_type: "fb_exchange_token",
    client_id: cfg.appId,
    client_secret: cfg.appSecret,
    fb_exchange_token: short.access_token,
  });
  const userToken = long.access_token ?? short.access_token;

  const [me, perms, accounts] = await Promise.all([
    graph<{ id: string; name?: string }>(cfg, "/me", userToken, { fields: "id,name" }),
    graphList<{ permission: string; status: string }>(
      cfg, "/me/permissions", userToken, {}, 125, (p) => p.permission,
    ),
    graphList<{ id: string; name: string; access_token?: string; tasks?: string[] }>(
      cfg, "/me/accounts", userToken,
      { fields: input.messenger ? "id,name,access_token,tasks" : "id,name,access_token" },
      250, (p) => p.id, 10,
    ),
  ]);
  // Never replace an existing connection with an incomplete Page list.
  if (accounts.hasMore || perms.hasMore) return { ok: false, reason: "incomplete_listing" };
  const granted = perms.rows.filter((p) => p.status === "granted").map((p) => p.permission);
  const messenger = Boolean(input.messenger && MESSENGER_ACCESS.every((s) => granted.includes(s)));
  const pages: StoredPage[] = accounts.rows
    .filter((p) => p.access_token && /^\d+$/.test(p.id))
    .map((p) => ({
      id: p.id, name: p.name.slice(0, 120), token_enc: sealSecret(p.access_token!),
      messenger: messenger && p.tasks?.some((task) => MESSAGING_TASKS.has(task)) === true,
    }));
  const messengerAvailable = pages.some((p) => p.messenger);
  if (input.messenger && !messengerAvailable) return { ok: false, reason: "messenger_missing" };

  const { error } = await admin()
    .from("user_connections")
    .upsert(
      {
        user_id: input.userId,
        tenant_id: input.tenantId,
        provider: "facebook",
        account_email: null,
        scopes: granted,
        refresh_token_enc: sealSecret(userToken),
        access_token_enc: null,
        access_token_expires_at: null,
        status: "active",
        metadata: { name: me.name?.slice(0, 120) ?? null, pages },
      },
      { onConflict: "user_id,tenant_id,provider" },
    );
  if (error) return { ok: false, reason: "store_failed" };
  return { ok: true, pages: pages.length, messengerAvailable };
}

export async function disconnectFacebook(userId: string, tenantId: string): Promise<void> {
  const row = await readFacebook(userId, tenantId);
  if (!row) return;
  const cfg = facebookConfig();
  const token = openSecret(row.refresh_token_enc);
  // Removes the app's permissions on Facebook too, so nothing is left behind there.
  if (cfg && token) await graph(cfg, "/me/permissions", token, {}, "DELETE").catch(() => undefined);
  const { error } = await admin().from("user_connections").delete()
    .eq("id", row.id).eq("user_id", userId).eq("tenant_id", tenantId).eq("provider", "facebook");
  if (error) throw new FacebookError("unavailable");
}

/** Never guess when a Page is missing, ambiguous, or outside the user's connection. */
async function pageAccess(userId: string, tenantId: string, pageId?: string) {
  const cfg = facebookConfig();
  if (!cfg || !secretBoxReady()) throw new FacebookError("not_configured");
  const row = await readFacebook(userId, tenantId);
  if (!row) throw new FacebookError("not_connected");
  if (row.status === "expired") throw new FacebookError("expired");
  const pages = row.metadata?.pages ?? [];
  const requested = pageId?.trim();
  const matches = requested === undefined ? pages : pages.filter((p) =>
    /^\d+$/.test(requested) ? p.id === requested : p.name.toLowerCase() === requested.toLowerCase(),
  );
  if (matches.length > 1) throw new FacebookError("choose_page");
  const page = matches[0];
  if (!page || !/^\d+$/.test(page.id)) throw new FacebookError("no_page");
  const token = openSecret(page.token_enc);
  if (!token) throw new FacebookError("expired");
  const markExpired = async () => {
    // A response in flight must never expire a newly reconnected account.
    await admin().from("user_connections").update({ status: "expired" })
      .eq("id", row.id).eq("user_id", userId).eq("tenant_id", tenantId)
      .eq("provider", "facebook").eq("updated_at", row.updated_at);
  };
  return { cfg, page, token, markExpired, messengerAvailable: canReadMessenger(row, page) };
}

interface RawPost {
  id: string;
  message?: string;
  created_time?: string;
  permalink_url?: string;
  full_picture?: string;
  status_type?: string;
  shares?: { count?: number };
  reactions?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number }; data?: RawComment[] };
  attachments?: { data?: Array<{ media_type?: string; type?: string; title?: string; description?: string }> };
}

interface RawComment {
  id: string;
  message?: string;
  created_time?: string;
  like_count?: number;
  from?: { name?: string };
}

export interface PostSummary {
  id: string;
  page: string;
  text: string;
  posted: string;
  link: string | null;
  kind: string;
  reactions: number | null;
  comments: number | null;
  shares: number | null;
  /** Meta's post views and unique viewers, when Meta still reports them for the post. */
  views: number | null;
  viewers: number | null;
}

const POST_FIELDS =
  "id,message,created_time,permalink_url,status_type,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),attachments{media_type,type,title,description}";

function summarize(page: string, p: RawPost): PostSummary {
  const media = p.attachments?.data?.[0];
  return {
    id: p.id,
    page,
    text: (p.message ?? media?.description ?? media?.title ?? "").slice(0, 600),
    posted: p.created_time ?? "",
    link: p.permalink_url ?? null,
    kind: (media?.media_type ?? media?.type ?? p.status_type ?? "post").toLowerCase(),
    reactions: p.reactions?.summary?.total_count ?? null,
    comments: p.comments?.summary?.total_count ?? null,
    shares: p.shares?.count ?? null,
    views: null,
    viewers: null,
  };
}

/** Views and unique viewers for a post; null when Meta does not report them (they change often). */
async function postViews(cfg: FacebookConfig, token: string, postId: string): Promise<{ views: number | null; viewers: number | null }> {
  try {
    const data = await graph<{ data?: Array<{ name: string; values?: Array<{ value?: number }> }> }>(
      cfg,
      `/${postId}/insights`,
      token,
      { metric: "post_media_view,post_total_media_view_unique" },
    );
    const value = (name: string) => {
      const v = data.data?.find((m) => m.name === name)?.values?.[0]?.value;
      return typeof v === "number" ? v : null;
    };
    return { views: value("post_media_view"), viewers: value("post_total_media_view_unique") };
  } catch (error) {
    if (error instanceof FacebookError && error.reason === "expired") throw error;
    return { views: null, viewers: null };
  }
}

export async function withPage<T>(
  userId: string,
  tenantId: string,
  pageId: string | undefined,
  run: (a: Awaited<ReturnType<typeof pageAccess>>) => Promise<T>,
): Promise<T> {
  const access = await pageAccess(userId, tenantId, pageId);
  try {
    return await run(access);
  } catch (error) {
    if (error instanceof FacebookError && error.reason === "expired") await access.markExpired();
    throw error;
  }
}

/** The Page's recent posts, with missing engagement metrics left unknown. */
export async function recentPosts(
  userId: string,
  tenantId: string,
  opts: { pageId?: string; limit?: number; since?: string },
): Promise<{ page: string; posts: PostSummary[]; hasMore: boolean }> {
  return withPage(userId, tenantId, opts.pageId, async ({ cfg, page, token }) => {
    const params: Record<string, string> = { fields: POST_FIELDS };
    if (opts.since) {
      const since = Date.parse(opts.since);
      if (!Number.isFinite(since)) throw new FacebookError("invalid_date");
      params.since = String(Math.floor(since / 1000));
    }
    const { rows, hasMore } = await graphList<RawPost>(
      cfg, `/${page.id}/posts`, token, params, boundedLimit(opts.limit, 10, 25), (p) => p.id,
    );
    const posts = rows.map((p) => summarize(page.name, p));
    // Views for the few most engaged, so ranking a viral post does not cost a call per post.
    const score = (p: PostSummary) => (p.reactions ?? 0) + (p.comments ?? 0) * 2 + (p.shares ?? 0) * 3;
    const top = [...posts].sort((a, b) => score(b) - score(a)).slice(0, 5);
    await Promise.all(
      top.map(async (p) => {
        Object.assign(p, await postViews(cfg, token, p.id));
      }),
    );
    return { page: page.name, posts, hasMore };
  });
}

/** One post in depth: its text, engagement, views and its top comments. */
export async function postDetails(
  userId: string,
  tenantId: string,
  postId: string,
): Promise<PostSummary & {
  topComments: Array<{ from: string; text: string; likes: number; when: string }> | null;
  moreComments: boolean | null;
}> {
  if (!/^\d+_\d+$/.test(postId)) throw new FacebookError("invalid_post");
  const pageId = postId.split("_")[0];
  return withPage(userId, tenantId, pageId, async ({ cfg, page, token }) => {
    const [post, comments, views] = await Promise.all([
      graph<RawPost>(cfg, `/${postId}`, token, { fields: POST_FIELDS }),
      graphList<RawComment>(cfg, `/${postId}/comments`, token, {
        fields: "id,message,created_time,like_count,from{name}",
        order: "reverse_chronological",
        filter: "toplevel",
      }, 40, (c) => c.id).catch((error) => {
        if (error instanceof FacebookError && error.reason === "expired") throw error;
        return null;
      }),
      postViews(cfg, token, postId),
    ]);
    if (post.id !== postId) throw new FacebookError("not_found");
    const topComments = comments?.rows
      .filter((c) => c.message)
      .sort((a, b) => (b.like_count ?? 0) - (a.like_count ?? 0))
      .slice(0, 20)
      .map((c) => ({ from: c.from?.name ?? "Someone", text: (c.message ?? "").slice(0, 300), likes: c.like_count ?? 0, when: c.created_time ?? "" }));
    return {
      ...summarize(page.name, post), ...views, topComments: topComments ?? null,
      moreComments: comments ? comments.hasMore || comments.rows.length > 20 : null,
    };
  });
}
