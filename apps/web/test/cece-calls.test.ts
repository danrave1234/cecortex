import { afterEach, describe, expect, it, vi } from "vitest";
import { DELETE, POST as register } from "../src/app/api/calls/devices/route";
import { POST as signOut } from "../src/app/auth/signout/route";
import { PHONE_COOKIE } from "../src/lib/calls/calls";
import { finishPhoneRegistration, phoneRingsHere, registerThisPhone, setPhoneRinging } from "../src/lib/calls/client";

const user = "00000000-0000-4000-8000-000000000001";
const tenant = "00000000-0000-4000-8000-000000000002";
const phone = "00000000-0000-4000-8000-000000000003";
const token = "example-test-phone-token-00000";
const logout = vi.fn();
const deleted = vi.fn();

vi.mock("../src/lib/supabase/server", () => ({
  createSessionClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: user } } }), signOut: logout },
  }),
  createAdminClient: () => ({
    from: () => ({
      upsert: () => ({ select: () => ({ single: async () => ({ data: { id: phone } }) }) }),
      delete: () => ({
        eq: (field: string, value: string) => ({
          eq: (key: string, id: string) => deleted({ [field]: value, [key]: id }),
        }),
      }),
    }),
  }),
}));

vi.mock("../src/lib/calls/routes", () => ({
  callerInWorkspace: async () => ({
    ok: true, access: { user: { userId: user } }, workspace: { tenantId: tenant },
  }),
  callsFailure: () => new Response(null, { status: 503 }),
}));

function request(path: string, method: string, body?: object, cookie?: string) {
  return new Request("https://example.com" + path, {
    method,
    headers: cookie ? { cookie } : {},
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("call registrations", () => {
  it("revokes just the signed-in user's current phone and keeps its token out of cookies", async () => {
    const res = await register(request("/api/calls/devices", "POST", { device: { kind: "fcm", token } }));
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${PHONE_COOKIE}=${phone}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).not.toContain(token);
    deleted.mockResolvedValueOnce({});
    const out = await signOut(request("/auth/signout", "POST", undefined, cookie.split(";")[0]));
    expect(deleted).toHaveBeenCalledExactlyOnceWith({ user_id: user, id: phone });
    expect(logout).toHaveBeenCalledWith({ scope: "local" });
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe("https://example.com/login");
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("leaves all phones registered on ordinary web sign-out", async () => {
    await signOut(request("/auth/signout", "POST"));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(deleted).not.toHaveBeenCalled();
  });

  it("still signs out with a warning if calls are unavailable", async () => {
    deleted.mockResolvedValueOnce({ error: { message: "offline" } });
    const out = await signOut(request("/auth/signout", "POST", undefined, `${PHONE_COOKIE}=${phone}`));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(out.headers.get("location")).toBe("https://example.com/login?error=phone");
  });

  it("can turn off a phone even when native token lookup fails", async () => {
    deleted.mockResolvedValueOnce({});
    const response = await DELETE(request("/api/calls/devices", "DELETE", {}, `${PHONE_COOKIE}=${phone}`));
    expect(response.ok).toBe(true);
    expect(deleted).toHaveBeenCalledExactlyOnceWith({ user_id: user, id: phone });
  });

  it("does not report calls are off on network or server failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(new Response(null, { status: 503 })));
    expect(await setPhoneRinging("test", false, token)).toBe(false);
    expect(await setPhoneRinging("test", false, token)).toBe(false);
    expect(phoneRingsHere()).toBe(true);
  });

  it("serializes token refresh and opt-out, and blocks registration during logout", async () => {
    const status = {
      supported: true, pushConfigured: true, kind: "fcm", token, notifications: "granted", fullScreen: true,
    } as const;
    const send = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", send);
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => null,
        setItem: () => { throw new Error("storage full"); },
      },
    });
    const initial = registerThisPhone("test", status);
    const off = setPhoneRinging("test", false, token);
    const refresh = registerThisPhone("test", status);
    expect(await Promise.all([initial, off, refresh])).toEqual([true, true, false]);
    expect(send.mock.calls.map(([, init]) => init.method)).toEqual(["POST", "DELETE"]);
    expect(phoneRingsHere()).toBe(false);
    await setPhoneRinging("test", true);
    await finishPhoneRegistration();
    expect(await registerThisPhone("test", status)).toBe(false);
  });
});
