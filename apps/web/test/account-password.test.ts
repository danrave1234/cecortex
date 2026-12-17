import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestPasswordCode, saveAccountPassword } from "../src/app/app/account/passwordActions";

const auth = { getUser: vi.fn(), updateUser: vi.fn(), reauthenticate: vi.fn() };
vi.mock("../src/lib/supabase/server", () => ({
  createSessionClient: async () => ({ auth }),
  createAdminClient: () => { throw new Error("Never use an admin client for password changes"); },
}));

const example = "example-only-2026";
let user: { id: string; email: string; email_confirmed_at?: string; identities: { provider: string }[] };
function form(changes: Record<string, string> = {}) {
  const data = new FormData();
  for (const [name, value] of Object.entries({
    accountId: user.id, password: example, confirm: example, ...changes,
  })) data.set(name, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  user = {
    id: crypto.randomUUID(), email: "test@example.org", email_confirmed_at: "2026-12-01T00:00:00Z",
    identities: [{ provider: "google" }],
  };
  auth.getUser.mockResolvedValue({ data: { user }, error: null });
  auth.updateUser.mockResolvedValue({ data: { user }, error: null });
  auth.reauthenticate.mockResolvedValue({ error: null });
});

describe("account password", () => {
  it("sets a Google user's first password on their verified session and ignores supplied addresses", async () => {
    const result = await saveAccountPassword(form({ email: "someone-else@example.org" }));
    expect(result.success).toContain("Password saved");
    expect(auth.updateUser).toHaveBeenCalledExactlyOnceWith({ password: example });
    expect(auth.reauthenticate).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(example);
  });

  it("works for existing email sign-ins and forwards only explicitly provided current passwords", async () => {
    user.identities = [{ provider: "email" }];
    auth.updateUser.mockResolvedValueOnce({ error: { code: "validation_failed", message: "Current password required" } });
    expect(await saveAccountPassword(form())).toMatchObject({ needCurrent: true });
    expect((await saveAccountPassword(form({ currentPassword: "existing-example" }))).success).toBeTruthy();
    expect(auth.updateUser).toHaveBeenLastCalledWith({ password: example, current_password: "existing-example" });
  });

  it.each(["short", "        ", "a".repeat(73), "😀".repeat(19)])("validates the new password before contacting Auth", async (password) => {
    expect((await saveAccountPassword(form({ password, confirm: password }))).error).toBeTruthy();
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("rejects a mismatched confirmation, malformed code and missing current password", async () => {
    for (const fields of [{ confirm: "other" }, { nonce: "bad" }, { currentPassword: "" }]) {
      expect((await saveAccountPassword(form(fields))).error).toBeTruthy();
    }
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("checks identity for the password and code requests, including changed or revoked sessions", async () => {
    for (const id of ["", "different-user"]) {
      expect((await saveAccountPassword(form({ accountId: id }))).expired).toBe(true);
      expect((await requestPasswordCode(id)).expired).toBe(true);
    }
    auth.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    expect((await saveAccountPassword(form())).expired).toBe(true);
    expect((await requestPasswordCode(user.id)).expired).toBe(true);
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(auth.reauthenticate).not.toHaveBeenCalled();
  });

  it("requires a confirmed sign-in address", async () => {
    delete user.email_confirmed_at;
    expect((await saveAccountPassword(form())).error).toContain("Confirm");
    expect((await requestPasswordCode(user.id)).error).toContain("Confirm");
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(auth.reauthenticate).not.toHaveBeenCalled();
  });

  it("only requests a code on demand and supports retries after a bad code", async () => {
    auth.updateUser.mockResolvedValueOnce({ error: { code: "reauthentication_needed" } })
      .mockResolvedValueOnce({ error: { code: "reauthentication_not_valid" } });
    expect((await saveAccountPassword(form())).needCode).toBe(true);
    expect(auth.reauthenticate).not.toHaveBeenCalled();
    expect((await requestPasswordCode(user.id)).success).toBeTruthy();
    expect(auth.reauthenticate).toHaveBeenCalledTimes(1);
    expect((await saveAccountPassword(form({ nonce: "000000" }))).needCode).toBe(true);
    expect((await saveAccountPassword(form({ nonce: " 001234 " }))).success).toBeTruthy();
    expect(auth.updateUser).toHaveBeenLastCalledWith({ password: example, nonce: "001234" });
  });

  it("limits verification messages per verified user", async () => {
    for (let n = 0; n < 3; n++) await requestPasswordCode(user.id);
    expect((await requestPasswordCode(user.id)).error).toMatch(/wait/i);
    expect(auth.reauthenticate).toHaveBeenCalledTimes(3);
  });

  it("handles server errors without leaking submitted values or claiming success", async () => {
    auth.updateUser.mockResolvedValueOnce({ error: { code: "same_password" } })
      .mockResolvedValueOnce({ error: { status: 429 } })
      .mockRejectedValueOnce(new Error(example));
    expect((await saveAccountPassword(form())).error).toMatch(/different/);
    expect((await saveAccountPassword(form())).error).toMatch(/wait/i);
    const result = await saveAccountPassword(form());
    expect(result.error).toBeTruthy();
    expect(result.success).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(example);
  });
});
