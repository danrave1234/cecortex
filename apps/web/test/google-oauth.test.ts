import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as start } from "../src/app/api/connections/google/start/route";
import { GET as callback } from "../src/app/api/connections/google/callback/route";
import { OAUTH_COOKIE } from "../src/lib/connections/routes";

const origin = "https://example.test/api/connections/google";
const original = { userId: "member-1", email: "owner@example.test" };
const tenantId = "11111111-1111-4111-8111-111111111111";
const session = vi.fn();
const workspace = vi.fn();
const connect = vi.fn();

vi.mock("../src/lib/session", () => ({ getSessionUser: () => session() }));
vi.mock("../src/lib/userWorkspaces", () => ({
  findMemberWorkspace: (user: string, id: string) => workspace(user, id),
}));
vi.mock("../src/lib/connections/routes", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/lib/connections/routes")>(),
  googleRedirectUri: () => origin + "/callback",
  callerAndWorkspace: async () => ({ ok: true, access: { user: original }, workspace: { tenantId } }),
}));
vi.mock("../src/lib/connections/google", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/lib/connections/google")>(),
  googleConfig: () => ({ clientId: "example", clientSecret: "fixture" }),
  googleSetupMissing: () => [],
  completeGoogleConnection: (args: unknown) => connect(args),
}));

beforeEach(() => {
  session.mockResolvedValue(original);
  workspace.mockResolvedValue({ tenantId });
  connect.mockResolvedValue({ ok: true });
});
afterEach(() => vi.resetAllMocks());

async function begin(native = false) {
  const response = await start(new Request(origin + "/start?tenantId=shop" + (native ? "&app=1" : "")));
  const auth = new URL(native ? (await response.json()).url : response.headers.get("location")!);
  const state = auth.searchParams.get("state")!;
  const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
  const url = origin + "/callback?code=example&state=" + state;
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { url, cookie, challenge: auth.searchParams.get("code_challenge") };
}

async function finish(url: string, cookie: string) {
  const response = await callback(new Request(url, { headers: { cookie } }));
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  return new URL(response.headers.get("location")!).searchParams.get("connection");
}

describe("Google account connection", () => {
  it("exchanges the code only for the initiating user and canonical workspace", async () => {
    const { url, cookie, challenge } = await begin();
    expect(await finish(url, cookie)).toBe("google_connected");
    expect(workspace).toHaveBeenCalledWith(original.userId, tenantId);
    expect(connect).toHaveBeenCalledWith(expect.objectContaining({ userId: original.userId, tenantId, code: "example" }));
    expect(createHash("sha256").update(connect.mock.calls[0]![0].verifier).digest("base64url")).toBe(challenge);
  });

  it("rejects another member of the same workspace when the browser switches accounts", async () => {
    const { url, cookie } = await begin();
    session.mockResolvedValue({ userId: "member-2" });
    expect(await finish(url, cookie)).toBe("google_signed_out");
    expect(workspace).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("rejects a different workspace or revoked membership", async () => {
    for (const current of [{ tenantId: "different" }, null]) {
      const { url, cookie } = await begin();
      workspace.mockResolvedValue(current);
      expect(await finish(url, cookie)).toBe("google_failed");
    }
    expect(connect).not.toHaveBeenCalled();
  });

  it("rejects pre-upgrade cookies and changed state before reading a session", async () => {
    const { url, cookie } = await begin();
    const old = { s: new URL(url).searchParams.get("state"), v: "fixture", t: tenantId };
    expect(await finish(url, OAUTH_COOKIE + "=" + Buffer.from(JSON.stringify(old)).toString("base64url")))
      .toBe("google_expired");
    expect(await finish(url + "changed", cookie)).toBe("google_expired");
    expect(session).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("hands the browser result to the phone and checks the user in the original WebView", async () => {
    const { url, cookie } = await begin(true);
    const browser = await callback(new Request(url));
    const deepLink = new URL(browser.headers.get("location")!);
    expect(deepLink.protocol).toBe("com.cecortex.app:");
    expect(deepLink.pathname).toBe("/google");
    expect(session).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(await finish(origin + "/callback" + deepLink.search, cookie)).toBe("google_connected");
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
