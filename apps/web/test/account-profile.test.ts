import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateProfileAction } from "../src/app/app/account/profileActions";
import { getAccountProfile } from "../src/lib/accountProfile";
import { getSessionUser } from "../src/lib/session";

const user = {
  id: "acct-a",
  email: "ana@example.test",
  email_confirmed_at: "2026-12-10T00:00:00Z",
  user_metadata: { full_name: "Google Name", email: "ignored@example.test", providers: ["fake"] },
  identities: [{ provider: "google" }],
  app_metadata: { provider: "google", providers: ["google", "email"] },
};
const getUser = vi.fn();
const lookup = vi.fn();
const patch = vi.fn();
const revalidate = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidate(path) }));
vi.mock("../src/lib/supabase/server", () => ({
  createSessionClient: async () => ({
    auth: { getUser },
    from(table: string) {
      const filters: Record<string, string> = {};
      let changes: object | undefined;
      let columns: string;
      const builder = {
        update(values: object) { changes = values; return builder; },
        select(fields: string) { columns = fields; return builder; },
        eq(key: string, value: string) { filters[key] = value; return builder; },
        maybeSingle() {
          const query = { table, filters, columns };
          return changes ? patch(query, changes) : lookup(query);
        },
      };
      return builder;
    },
  }),
}));

function form(fields: Record<string, string> = {}) {
  const body = new FormData();
  for (const [key, value] of Object.entries({ accountId: user.id, fullName: " Ana   Gómez ", username: "  AnA.Shop ", ...fields })) {
    body.set(key, value);
  }
  return body;
}

beforeEach(() => {
  vi.resetAllMocks();
  getUser.mockResolvedValue({ data: { user }, error: null });
  lookup.mockResolvedValue({ data: { full_name: "Ana Gómez", username: "ana.shop" }, error: null });
  patch.mockResolvedValue({ data: { id: user.id }, error: null });
});

describe("personal profile", () => {
  it("uses the saved name after a Google sign-in and trusts only Auth for verified identity", async () => {
    expect(await getAccountProfile()).toEqual({
      id: user.id, email: user.email, emailConfirmed: true,
      fullName: "Ana Gómez", username: "ana.shop", providers: ["google", "email"],
    });
    expect(lookup).toHaveBeenCalledWith({ table: "profiles", columns: "full_name,username", filters: { id: user.id } });
    expect((await getSessionUser({ readProfile: true }))?.fullName).toBe("Ana Gómez");
  });

  it("avoids a profile query for ordinary authentication checks", async () => {
    expect(await getSessionUser()).toMatchObject({ userId: user.id, email: user.email });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("keeps account access and marks a missing or unavailable profile as unavailable", async () => {
    lookup.mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "42501" } })
      .mockRejectedValueOnce(new Error("offline"));
    for (let i = 0; i < 3; ++i) {
      expect(await getAccountProfile()).toMatchObject({
        profileUnavailable: true, email: user.email, fullName: "Google Name", username: "",
      });
    }
  });

  it("updates the two allowed fields for the signed-in user, without echoing previous form state", async () => {
    const body = form({ email: "ignored@example.test", isAdmin: "true", id: "acct-b" });
    expect(await updateProfileAction({ username: "ignored" }, body)).toEqual({
      success: "Profile saved.", fullName: "Ana Gómez", username: "ana.shop",
    });
    expect(patch).toHaveBeenCalledWith(
      { table: "profiles", columns: "id", filters: { id: user.id } },
      { full_name: "Ana Gómez", username: "ana.shop" },
    );
    expect(revalidate).toHaveBeenCalledWith("/app");
    expect(revalidate).toHaveBeenCalledWith("/app/account");
  });

  it("clears a username only for an explicit blank value", async () => {
    const body = form();
    body.delete("username");
    expect((await updateProfileAction({}, body)).error).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
    expect((await updateProfileAction({}, form({ username: " " }))).username).toBe("");
    expect(patch.mock.calls[0]?.[1]).toEqual({ full_name: "Ana Gómez", username: null });
  });

  it("blocks missing sessions, expired sessions and account changes across tabs", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
      .mockResolvedValueOnce({ data: { user }, error: { code: "expired" } });
    expect(await getAccountProfile()).toBeNull();
    expect((await updateProfileAction({}, form())).error).toMatch(/sign in/i);
    expect((await updateProfileAction({}, form({ accountId: "acct-b" }))).error).toMatch(/reload/i);
    expect(lookup).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
  });

  it("rejects invalid display names and sign-in handles before writing", async () => {
    for (const fullName of ["  ", "x".repeat(121)]) {
      expect((await updateProfileAction({}, form({ fullName }))).error).toBeTruthy();
    }
    for (const username of ["x", ".ana", "a..b", "ana@example.test", "x".repeat(31)]) {
      expect((await updateProfileAction({}, form({ username }))).error).toBeTruthy();
    }
    expect(patch).not.toHaveBeenCalled();
  });

  it("reports duplicate, missing and failed writes without disclosing database details", async () => {
    patch.mockResolvedValueOnce({ error: { code: "23505", message: "private" } })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockRejectedValueOnce(new Error("private"));
    expect((await updateProfileAction({}, form())).error).toMatch(/taken/i);
    for (let i = 0; i < 2; ++i) {
      expect((await updateProfileAction({}, form())).error).toMatch(/try again/i);
    }
    expect(revalidate).not.toHaveBeenCalled();
  });
});
