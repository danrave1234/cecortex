import { createHmac, randomBytes } from "node:crypto";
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

export const GRAPH_VERSION = "v25.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const TIMEOUT_MS = 8000;

/** Read-only Page permissions: the Page list, posts and their engagement, comments, and stats. */
export const FACEBOOK_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_read_user_content", "read_insights"] as const;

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

export function newFacebookState(): string {
  return randomBytes(24).toString("base64url");
}

export function facebookAuthUrl(cfg: FacebookConfig, redirectUri: string, state: string): string {
  // An app built for Facebook Login for Business asks for its permissions through a saved
  // configuration in the Meta dashboard, not a scope list.
  const configId = process.env.FACEBOOK_LOGIN_CONFIG_ID?.trim();
  const params = new URLSearchParams({
    client_id: cfg.appId,
    redirect_uri: redirectUri,
    state,
    response_type: "code",
    ...(configId
      ? { config_id: configId, override_default_response_type: "true" }
      : { scope: FACEBOOK_SCOPES.join(","), auth_type: "rerequest" }),
  });
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
}

/** Meta's recommended proof that a call with this token comes from the app's own server. */
function proof(cfg: FacebookConfig, token: string): string {
  return createHmac("sha256", cfg.appSecret).update(token).digest("hex");
}

interface GraphError {
  error?: { message?: string; code?: number; type?: string };
}

class FacebookNotConnected extends Error {
  constructor(readonly reason: "not_connected" | "expired" | "not_configured") {
    super(reason);
  }
}

async function graph<T>(cfg: FacebookConfig, path: string, token: string, params: Record<string, string> = {}, init: RequestInit = {}): Promise<T> {
  const url = new URL(`${GRAPH}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", token);
  url.searchParams.set("appsecret_proof", proof(cfg, token));
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const data = (await res.json().catch(() => ({}))) as T & GraphError;
  if (!res.ok || data.error) {
    // 190: the token is no longer valid (password changed, app removed, permission revoked).
    if (data.error?.code === 190) throw new FacebookNotConnected("expired");
    throw new Error(`Facebook answered ${res.status}: ${(data.error?.message ?? "").slice(0, 200)}`);
  }
  return data;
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
}

interface FacebookRow {
  id: string;
  account_email: string | null;
  scopes: string[];
  refresh_token_enc: string;
  status: "active" | "expired";
  metadata: { pages?: StoredPage[]; name?: string } | null;
}

async function readFacebook(userId: string, tenantId: string): Promise<FacebookRow | null> {
  const { data, error } = await admin()
    .from("user_connections")
    .select("id, account_email, scopes, refresh_token_enc, status, metadata")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .eq("provider", "facebook")
    .maybeSingle();
  if (error) throw new Error(`Could not read the Facebook connection: ${error.message}`);
  return (data as FacebookRow | null) ?? null;
}

export interface FacebookConnectionStatus {
  connected: boolean;
  name: string | null;
  status: "active" | "expired" | null;
  pages: Array<{ id: string; name: string }>;
  /** True when every permission Cece uses was granted. */
  complete: boolean;
}

export async function facebookStatus(userId: string, tenantId: string): Promise<FacebookConnectionStatus> {
  const row = await readFacebook(userId, tenantId);
  if (!row) return { connected: false, name: null, status: null, pages: [], complete: false };
  return {
    connected: true,
    name: row.metadata?.name ?? null,
    status: row.status,
    pages: (row.metadata?.pages ?? []).map((p) => ({ id: p.id, name: p.name })),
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
}): Promise<{ ok: true; pages: number } | { ok: false; reason: string }> {
  const { cfg } = input;
  const exchange = async (params: Record<string, string>) => {
    const url = new URL(`${GRAPH}/oauth/access_token`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    return (await res.json().catch(() => ({}))) as { access_token?: string } & GraphError;
  };
  const short = await exchange({
    client_id: cfg.appId,
    client_secret: cfg.appSecret,
    redirect_uri: input.redirectUri,
    code: input.code,
  });
  if (!short.access_token) return { ok: false, reason: short.error?.message ?? "no_token" };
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
    graph<{ data?: Array<{ permission: string; status: string }> }>(cfg, "/me/permissions", userToken),
    graph<{ data?: Array<{ id: string; name: string; access_token?: string }> }>(cfg, "/me/accounts", userToken, {
      fields: "id,name,access_token",
      limit: "25",
    }),
  ]);
  const granted = (perms.data ?? []).filter((p) => p.status === "granted").map((p) => p.permission);
  const pages: StoredPage[] = (accounts.data ?? [])
    .filter((p) => p.access_token)
    .map((p) => ({ id: p.id, name: p.name.slice(0, 120), token_enc: sealSecret(p.access_token!) }));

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
  return { ok: true, pages: pages.length };
}

export async function disconnectFacebook(userId: string, tenantId: string): Promise<void> {
  const row = await readFacebook(userId, tenantId);
  if (!row) return;
  const cfg = facebookConfig();
  const token = openSecret(row.refresh_token_enc);
  // Removes the app's permissions on Facebook too, so nothing is left behind there.
  if (cfg && token) await graph(cfg, "/me/permissions", token, {}, { method: "DELETE" }).catch(() => undefined);
  const { error } = await admin().from("user_connections").delete().eq("id", row.id);
  if (error) throw new Error(`Could not remove the Facebook connection: ${error.message}`);
}

/** The Page to use and its token: the one named, or the only one, or the first. */
async function pageAccess(userId: string, tenantId: string, pageId?: string) {
  const cfg = facebookConfig();
  if (!cfg || !secretBoxReady()) throw new FacebookNotConnected("not_configured");
  const row = await readFacebook(userId, tenantId);
  if (!row) throw new FacebookNotConnected("not_connected");
  if (row.status === "expired") throw new FacebookNotConnected("expired");
  const pages = row.metadata?.pages ?? [];
  const page = pages.find((p) => p.id === pageId || p.name.toLowerCase() === pageId?.toLowerCase()) ?? pages[0];
  if (!page) throw new Error("No Page was shared when Facebook was connected.");
  const token = openSecret(page.token_enc);
  if (!token) throw new FacebookNotConnected("expired");
  const markExpired = async () => {
    await admin().from("user_connections").update({ status: "expired" }).eq("id", row.id);
  };
  return { cfg, page, token, markExpired };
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
  reactions: number;
  comments: number;
  shares: number;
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
    reactions: p.reactions?.summary?.total_count ?? 0,
    comments: p.comments?.summary?.total_count ?? 0,
    shares: p.shares?.count ?? 0,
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
  } catch {
    return { views: null, viewers: null };
  }
}

async function withPage<T>(
  userId: string,
  tenantId: string,
  pageId: string | undefined,
  run: (a: Awaited<ReturnType<typeof pageAccess>>) => Promise<T>,
): Promise<T> {
  const access = await pageAccess(userId, tenantId, pageId);
  try {
    return await run(access);
  } catch (error) {
    if (error instanceof FacebookNotConnected && error.reason === "expired") await access.markExpired();
    throw error;
  }
}

/** The Page's recent posts with their engagement, most engaged first when asked to rank. */
export async function recentPosts(
  userId: string,
  tenantId: string,
  opts: { pageId?: string; limit?: number; since?: string },
): Promise<{ page: string; posts: PostSummary[] }> {
  return withPage(userId, tenantId, opts.pageId, async ({ cfg, page, token }) => {
    const params: Record<string, string> = { fields: POST_FIELDS, limit: String(Math.min(Math.max(opts.limit ?? 10, 1), 25)) };
    if (opts.since && !Number.isNaN(Date.parse(opts.since))) params.since = String(Math.floor(Date.parse(opts.since) / 1000));
    const data = await graph<{ data?: RawPost[] }>(cfg, `/${page.id}/posts`, token, params);
    const posts = (data.data ?? []).map((p) => summarize(page.name, p));
    // Views for the few most engaged, so ranking a viral post does not cost a call per post.
    const top = [...posts].sort((a, b) => b.reactions + b.comments * 2 + b.shares * 3 - (a.reactions + a.comments * 2 + a.shares * 3)).slice(0, 5);
    await Promise.all(
      top.map(async (p) => {
        Object.assign(p, await postViews(cfg, token, p.id));
      }),
    );
    return { page: page.name, posts };
  });
}

/** One post in depth: its text, engagement, views and its top comments. */
export async function postDetails(
  userId: string,
  tenantId: string,
  postId: string,
): Promise<PostSummary & { topComments: Array<{ from: string; text: string; likes: number; when: string }> }> {
  if (!/^\d+_\d+$/.test(postId)) throw new Error("That is not a Page post id.");
  const pageId = postId.split("_")[0];
  return withPage(userId, tenantId, pageId, async ({ cfg, page, token }) => {
    const [post, comments, views] = await Promise.all([
      graph<RawPost>(cfg, `/${postId}`, token, { fields: POST_FIELDS }),
      graph<{ data?: RawComment[] }>(cfg, `/${postId}/comments`, token, {
        fields: "id,message,created_time,like_count,from{name}",
        order: "reverse_chronological",
        filter: "toplevel",
        limit: "40",
      }).catch(() => ({ data: [] as RawComment[] })),
      postViews(cfg, token, postId),
    ]);
    const topComments = (comments.data ?? [])
      .filter((c) => c.message)
      .sort((a, b) => (b.like_count ?? 0) - (a.like_count ?? 0))
      .slice(0, 20)
      .map((c) => ({ from: c.from?.name ?? "Someone", text: (c.message ?? "").slice(0, 300), likes: c.like_count ?? 0, when: c.created_time ?? "" }));
    return { ...summarize(page.name, post), ...views, topComments };
  });
}
