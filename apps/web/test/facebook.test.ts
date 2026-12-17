import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as start } from "../src/app/api/connections/facebook/start/route";
import { GET as callback } from "../src/app/api/connections/facebook/callback/route";
import { FACEBOOK_SCOPES, FACEBOOK_MESSENGER_SCOPES, facebookStatus } from "../src/lib/connections/facebook";
import { isFacebookTool, runFacebookTool } from "../src/lib/connections/facebookTools";

const network = vi.fn();
const save = vi.fn();
const changes = vi.fn();
const page = { id: "101", name: "Bikes", token_enc: "sealed-page", messenger: true };
const user = "user";
const tenant = "tenant";
let currentUser: string;
let pages: typeof page[];
let scopes: string[];
let status: "active" | "expired";

vi.mock("../src/lib/connections/google", () => ({ privateOpenAiKey: () => "test" }));
vi.mock("../src/lib/connections/secretBox", () => ({
  secretBoxReady: () => true,
  openSecret: (s: string) => s.replace(/^sealed-/, ""),
  sealSecret: (s: string) => "sealed-" + s,
}));
vi.mock("../src/lib/session", () => ({ getSessionUser: async () => ({ userId: currentUser }) }));
vi.mock("../src/lib/userWorkspaces", () => ({
  findMemberWorkspace: async () => ({ tenantId: tenant }),
}));
vi.mock("../src/lib/connections/routes", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/lib/connections/routes")>(),
  facebookRedirectUri: () => "https://example.test/api/connections/facebook/callback",
  callerAndWorkspace: async () => ({ ok: true, access: { user: { userId: currentUser } }, workspace: { tenantId: tenant } }),
}));
vi.mock("../src/lib/supabase/server", () => ({
  createAdminClient: () => ({
    from(table: string) {
      expect(table).toBe("user_connections");
      const filters: Record<string, unknown> = {};
      const builder = {
        select: () => builder,
        eq(key: string, value: unknown) { filters[key] = value; return builder; },
        upsert: async (record: unknown) => { save(record); return { error: null }; },
        update(record: unknown) { changes(record, filters); return builder; },
        async maybeSingle() {
          expect(filters.provider).toBe("facebook");
          const connected = [user, "other-user"].includes(String(filters.user_id))
            && [tenant, "other-tenant"].includes(String(filters.tenant_id));
          return {
            data: connected ? { id: "connection", updated_at: "version", status, metadata: { pages }, scopes } : null,
            error: null,
          };
        },
      };
      return builder;
    },
  }),
}));

beforeEach(() => {
  vi.stubEnv("FACEBOOK_APP_ID", "app-test");
  vi.stubEnv("FACEBOOK_APP_SECRET", "test-only");
  vi.stubEnv("FACEBOOK_LOGIN_CONFIG_ID", "");
  vi.stubEnv("FACEBOOK_MESSENGER_LOGIN_CONFIG_ID", "");
  vi.stubGlobal("fetch", network);
  currentUser = user;
  pages = [page];
  scopes = [...FACEBOOK_MESSENGER_SCOPES];
  status = "active";
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const call = (name: string, args: object = {}, owner = user, workspace = tenant) =>
  runFacebookTool({ id: "tool", name, arguments: JSON.stringify(args) }, owner, workspace);
const begin = (option = "") => start(new Request("https://example.test/api/connections/facebook/start?tenantId=shop" + option));
async function finish() {
  const response = await begin("&messenger=1");
  const state = new URL(response.headers.get("location")!).searchParams.get("state");
  return callback(new Request("https://example.test/api/connections/facebook/callback?code=test&state=" + state, {
    headers: { cookie: response.headers.get("set-cookie")!.split(";")[0]! },
  }));
}

describe("Facebook Page connection", () => {
  it("keeps existing Page permissions and requests Messenger only with explicit opt-in", async () => {
    const requested = async (option = "") => new URL((await begin(option)).headers.get("location")!).searchParams;
    expect((await requested()).get("scope")!.split(",")).toEqual([...FACEBOOK_SCOPES]);
    expect((await requested("&messenger=1")).get("scope")!.split(",")).toEqual([
      ...FACEBOOK_SCOPES, "pages_messaging", "pages_manage_metadata",
    ]);
    vi.stubEnv("FACEBOOK_LOGIN_CONFIG_ID", "pages-config");
    expect((await requested()).get("config_id")).toBe("pages-config");
    expect((await requested("&messenger=1")).get("connection")).toBe("facebook_messenger_unavailable");
    vi.stubEnv("FACEBOOK_MESSENGER_LOGIN_CONFIG_ID", "inbox-config");
    expect((await requested("&messenger=1")).get("config_id")).toBe("inbox-config");
    expect(network).not.toHaveBeenCalled();
  });

  it("rejects a callback if the user changed during OAuth, even within one workspace", async () => {
    const response = await begin("&messenger=1");
    const state = new URL(response.headers.get("location")!).searchParams.get("state");
    currentUser = "other-user";
    const result = await callback(new Request("https://example.test/callback?code=test&state=" + state, {
      headers: { cookie: response.headers.get("set-cookie")!.split(";")[0]! },
    }));
    expect(result.headers.get("location")).toContain("facebook_signed_out");
    expect(network).not.toHaveBeenCalled();
  });

  it("pages through accounts and confirms Messenger per Page before storing encrypted tokens", async () => {
    network.mockImplementation(async (url: URL) => {
      if (url.pathname.endsWith("/oauth/access_token")) return json({ access_token: "mock-access" });
      if (url.pathname.endsWith("/me")) return json({ id: "5", name: "Pat" });
      if (url.pathname.endsWith("/me/permissions")) {
        return json({ data: scopes.map((permission) => ({ permission, status: "granted" })) });
      }
      if (url.pathname.endsWith("/me/accounts")) {
        if (url.searchParams.get("after") === "second") {
          return json({ data: [
            { id: "102", name: "Other", tasks: ["MESSAGING"], access_token: "beta" },
            { id: "103", name: "New", tasks: ["PROFILE_PLUS_MESSAGING"], access_token: "gamma" },
          ] });
        }
        return json({
          data: [{ id: "101", name: "Shop", tasks: ["ANALYZE"], access_token: "alpha" }],
          paging: { next: "https://graph.facebook.com/me/accounts?after=second" },
        });
      }
      throw new Error("Unexpected URL");
    });
    expect((await finish()).headers.get("location")).toContain("facebook_messenger_connected");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      user_id: user, tenant_id: tenant, provider: "facebook",
      metadata: { name: "Pat", pages: [
        { id: "101", name: "Shop", token_enc: "sealed-alpha", messenger: false },
        { id: "102", name: "Other", token_enc: "sealed-beta", messenger: true },
        { id: "103", name: "New", token_enc: "sealed-gamma", messenger: true },
      ] },
    }));
    scopes = [...FACEBOOK_SCOPES];
    expect((await finish()).headers.get("location")).toContain("facebook_messenger_missing");
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("Page reads", () => {
  it("does not fall back to the first Page for missing, ambiguous or unshared names and post ids", async () => {
    pages.push({ ...page, id: "202", name: "Other" });
    expect(JSON.parse((await call("page_posts")).content).reason).toBe("choose_page");
    expect(JSON.parse((await call("page_posts", { page: "Wrong" })).content).reason).toBe("no_page");
    expect(JSON.parse((await call("page_post", { id: "303_3" })).content).reason).toBe("no_page");
    expect(JSON.parse((await call("page_posts", {}, user, "unknown")).content).reason).toBe("not_connected");
    expect(network).not.toHaveBeenCalled();
  });

  it("reads time-paginated posts, preserves filters and leaves unavailable metrics unknown", async () => {
    network.mockResolvedValueOnce(json({ data: [], paging: { next: "?until=1700000000" } }))
      .mockResolvedValueOnce(json({ data: [{ id: "101_1", message: "First" }] }))
      .mockResolvedValueOnce(json({ data: [] }));
    const result = await call("page_posts", { since: "2023-01-01" });
    const second = network.mock.calls[1]![0] as URL;
    expect(second.searchParams.get("since")).toBe("1672531200");
    expect(second.searchParams.get("until")).toBe("1700000000");
    expect(JSON.parse(result.content).posts[0]).toMatchObject({ reactions: null, comments: null, views: null });
    expect(result.readOutside).toBe(true);
  });

  it("distinguishes denied comments from an empty comment list", async () => {
    network.mockResolvedValueOnce(json({ id: "101_1" }))
      .mockResolvedValueOnce(json({ error: { code: 200 } }, 403))
      .mockResolvedValueOnce(json({ data: [] }));
    const result = await call("page_post", { id: "101_1" });
    expect(JSON.parse(result.content).post.topComments).toBeNull();
  });
});

describe("Page Messenger inbox", () => {
  it("requires explicit Messenger opt-in, grants and an active Page connection", async () => {
    expect(isFacebookTool("messenger_conversations")).toBe(true);
    expect(isFacebookTool("messenger_thread")).toBe(true);
    expect(isFacebookTool("messenger_send")).toBe(false);
    pages = [{ ...page, messenger: false }];
    expect((await facebookStatus(user, tenant)).messengerAvailable).toBe(false);
    expect(JSON.parse((await call("messenger_conversations")).content).reason).toBe("messenger_missing");
    pages = [page];
    scopes = scopes.filter((s) => s !== "pages_manage_metadata");
    expect((await facebookStatus(user, tenant)).pages[0]?.messengerAvailable).toBe(false);
    expect(JSON.parse((await call("messenger_conversations")).content).reason).toBe("messenger_missing");
    status = "expired";
    expect(JSON.parse((await call("messenger_conversations")).content).reason).toBe("expired");
    expect(network).not.toHaveBeenCalled();
  });

  it("paginates an empty page, binds references to the user, workspace and Page, and orders messages", async () => {
    const firstPage = { data: [], paging: { next: "https://untrusted.example/?after=wrong", cursors: { after: "next" } } };
    const conversation = {
      id: "t_99",
      participants: { data: [{ id: "101", name: "Bikes" }, { name: "Alex", id: "200", email: "private@example.test" }] },
      messages: { data: [{ id: "m2", from: { id: "200", name: "Alex" }, message: "Friday?" }] },
    };
    network.mockResolvedValueOnce(json(firstPage)).mockResolvedValueOnce(json({ data: [conversation] }));
    const inbox = await call("messenger_conversations", { query: "ALEX" });
    expect(inbox.readOutside).toBe(true);
    expect(inbox.content).not.toContain("private@example.test");
    const thread = JSON.parse(inbox.content).conversations[0];
    expect(thread.participants).toEqual(["Alex"]);
    expect(thread.latest.direction).toBe("customer");
    const [url, options] = network.mock.calls[1]!;
    expect(url.hostname).toBe("graph.facebook.com");
    expect(url.searchParams.get("after")).toBe("next");
    expect(url.searchParams.get("platform")).toBe("messenger");
    expect(url.searchParams.has("access_token")).toBe(false);
    expect(options).toMatchObject({ method: "GET", cache: "no-store", redirect: "error" });
    const args = { page: "101", id: thread.id };
    pages.push({ ...page, id: "202", name: "Other" });
    for (const result of [
      await call("messenger_thread", args, "other-user"),
      await call("messenger_thread", args, user, "other-tenant"),
      await call("messenger_thread", { ...args, page: "202" }),
      await call("messenger_thread", { ...args, id: "t_99" }),
    ]) expect(JSON.parse(result.content).reason).toBe("invalid_thread");
    expect(network).toHaveBeenCalledTimes(2);
    network.mockResolvedValueOnce(json({ data: conversation.messages.data, paging: { next: "?after=older" } }))
      .mockResolvedValueOnce(json({ data: [
        ...conversation.messages.data, { id: "m1", from: { id: "101", name: "Bikes" }, message: "When?" },
      ] }));
    const result = await call("messenger_thread", args);
    expect(result.readOutside).toBe(true);
    expect(JSON.parse(result.content).messages).toMatchObject([
      { direction: "page", text: "When?" }, { direction: "customer", text: "Friday?" },
    ]);
    expect(JSON.stringify(result.card)).not.toContain("Friday?");
  });

  it("stops a cursor loop and labels partial coverage", async () => {
    network.mockImplementation(async () => json({ data: [], paging: { next: "?after=repeated" } }));
    const result = await call("messenger_conversations");
    expect(JSON.parse(result.content).hasMore).toBe(true);
    expect(network).toHaveBeenCalledTimes(2);
  });

  it("does not turn malformed tool arguments into an unfiltered read", async () => {
    const invalid = await runFacebookTool({ id: "bad", name: "messenger_conversations", arguments: "{" }, user, tenant);
    expect(JSON.parse(invalid.content).reason).toBe("invalid_request");
    expect(JSON.parse((await call("messenger_conversations", { page: 101 })).content).reason).toBe("invalid_request");
    expect(network).not.toHaveBeenCalled();
  });

  it("separates rate limits, denied access, invalid responses and token expiry without leaking provider details", async () => {
    for (const [payload, reason] of [
      [{ error: { code: 4 } }, "rate_limit"], [{ error: { code: 200 } }, "permissions"],
      [{}, "unavailable"], [{ error: { code: 190, message: "provider-private-detail" } }, "expired"],
    ] as const) {
      network.mockResolvedValueOnce(json(payload));
      const result = await call("messenger_conversations");
      expect(JSON.parse(result.content).reason).toBe(reason);
      expect(result.content).not.toContain("provider-private-detail");
      expect(result.card).toMatchObject({ failed: true });
    }
    expect(changes).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenCalledWith({ status: "expired" }, {
      id: "connection", tenant_id: tenant, user_id: user, provider: "facebook", updated_at: "version",
    });
  });
});
