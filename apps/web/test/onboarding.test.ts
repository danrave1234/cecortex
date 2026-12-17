import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFoundationRepository } from "@cecortex/db";
import type { CreateTenantInput } from "@cecortex/domain";
import {
  requestPasswordResetAction,
  resendConfirmationAction,
  signInWithPasswordAction,
  signUpAction,
  updatePasswordAction,
} from "../src/app/login/actions";
import { GET as confirm } from "../src/app/auth/confirm/route";
import { GET as callback } from "../src/app/auth/callback/route";
import { createWorkspaceAction } from "../src/app/app/setup/actions";
import { getSessionUser } from "../src/lib/session";
import { loadUserWorkspaces } from "../src/lib/userWorkspaces";
import { safeNextPath } from "../src/lib/supabase/config";

const origin = "https://app.example.test";
const email = "alex@example.test";
const password = "example-only-password";
const user = {
  id: "3d5f3c2d-f45c-4374-8a9d-3d4214908312",
  email,
  identities: [{ provider: "email" }],
  user_metadata: { full_name: "Alex" },
  email_confirmed_at: "2026-12-10T00:00:00Z",
};
const initial = { error: null };
const auth = {
  signUp: vi.fn(), verifyOtp: vi.fn(), getUser: vi.fn(), exchangeCodeForSession: vi.fn(),
  signInWithPassword: vi.fn(), resetPasswordForEmail: vi.fn(), updateUser: vi.fn(), resend: vi.fn(),
};
const updateProfile = vi.fn();
const saveDetails = vi.fn();
const saveRole = vi.fn();
let repository: MemoryFoundationRepository;
let profile: { id: string; email: string } | null;
let requestId = 0;

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": `test-${requestId}` }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`redirect ${path}`); },
}));
vi.mock("@cecortex/db", async (importOriginal) => {
  const db = await importOriginal<typeof import("@cecortex/db")>();
  return {
    ...db,
    SupabaseFoundationRepository: class {
      constructor() { return repository; }
    },
  };
});
vi.mock("../src/lib/supabase/server", () => ({
  createSessionClient: async () => ({ auth }),
  createAdminClient: () => ({
    from(table: string) {
      if (table === "tenant_memberships") {
        let userId = "";
        const memberships = {
          select: () => memberships,
          eq(column: string, value: string) {
            if (column === "user_id") userId = value;
            return memberships;
          },
          async then(resolve: (value: unknown) => void) {
            const rows = await repository.listUserTenants(userId);
            resolve({ data: rows.map(({ tenant, membership }) => ({ tenants: tenant, role: membership.role })) });
          },
        };
        return memberships;
      }
      if (table !== "profiles") throw new Error("Unexpected table");
      const filters: Record<string, unknown> = {};
      let patch: unknown;
      const profiles = {
        update(value: unknown) { patch = value; return profiles; },
        select: () => profiles,
        eq(key: string, value: unknown) { filters[key] = value; return profiles; },
        is(key: string, value: unknown) { filters[key] = value; return profiles; },
        maybeSingle: async () => {
          if (patch) {
            updateProfile(patch, filters);
            return { data: { id: user.id }, error: null };
          }
          return { data: profile, error: null };
        },
      };
      return profiles;
    },
  }),
}));
vi.mock("../src/lib/workspaceSettings", () => ({
  saveWorkspaceSettings: (...args: unknown[]) => saveDetails(...args),
  saveUserRole: (...args: unknown[]) => saveRole(...args),
}));

function form(values: Record<string, string>) {
  const body = new FormData();
  for (const [key, value] of Object.entries(values)) body.set(key, value);
  return body;
}

const registration = () => form({ email, username: "Alex.Shop", password, next: "/app/setup" });
const details = () => form({
  name: "Alex’s shop", size: "team", timezone: "Asia/Manila", assistantName: "Cece",
  role: "Owner", businessProfile: "Repairs bikes.", assistantPurpose: "Track orders.",
});
const oldSite = process.env.SITE_URL;
beforeEach(() => {
  requestId++;
  process.env.SITE_URL = origin;
  repository = new class extends MemoryFoundationRepository {
    async createFirstWorkspace(userId: string, input: CreateTenantInput) {
      if ((await this.listUserTenants(userId)).length) return null;
      return (await this.createTenantWorkspace(userId, input)).tenant.id;
    }
  }();
  profile = null;
  auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  auth.signUp.mockResolvedValue({ data: { user, session: null }, error: null });
  auth.verifyOtp.mockImplementation(async () => {
    auth.getUser.mockResolvedValue({ data: { user }, error: null });
    return { error: null };
  });
});
afterEach(() => {
  if (oldSite === undefined) delete process.env.SITE_URL;
  else process.env.SITE_URL = oldSite;
  vi.resetAllMocks();
});

describe("customer onboarding", () => {
  it("registers, confirms an email, creates an owned workspace and opens it", async () => {
    expect(await signUpAction(initial, registration())).toEqual({ error: null, confirmationFor: email });
    expect(auth.signUp).toHaveBeenCalledWith(expect.objectContaining({
      email, options: expect.objectContaining({ emailRedirectTo: origin + "/auth/callback?next=%2Fapp%2Fsetup" }),
    }));
    expect(updateProfile).toHaveBeenCalledWith({ username: "alex.shop" }, { id: user.id, email, username: null });
    await expect(createWorkspaceAction(initial, details())).rejects.toThrow("redirect /login?next=/app/setup");
    const response = await confirm(new Request(origin + "/auth/confirm?type=signup&token_hash=test&next=/app/setup"));
    expect(auth.verifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "test" });
    expect(response.headers.get("location")).toBe(origin + "/app/setup");
    const person = await getSessionUser();
    expect(person?.emailConfirmed).toBe(true);
    expect(await loadUserWorkspaces(person!)).toHaveLength(0);
    await expect(createWorkspaceAction(initial, details())).rejects.toThrow("redirect /app");
    const [workspace] = await loadUserWorkspaces(person!);
    const [owned] = await repository.listUserTenants(user.id);
    expect(owned?.tenant).toMatchObject({
      id: workspace?.tenant.id,
      name: "Alex’s shop", tenantType: "brokerage", defaultTimezone: "Asia/Manila",
    });
    expect(owned?.membership).toMatchObject({ role: "owner", userId: user.id });
    expect(saveDetails).toHaveBeenCalledWith(workspace?.tenant.id, user.id, {
      businessProfile: "Repairs bikes.", assistantPurpose: "Track orders.",
    });
    expect(saveRole).toHaveBeenCalledWith(user.id, "Owner");
    expect((await createWorkspaceAction(initial, details())).error).toContain("already has a workspace");
    expect(await repository.listUserTenants(user.id)).toHaveLength(1);
    expect(saveDetails).toHaveBeenCalledTimes(1);
  });

  it("retries optional details without creating a second workspace or accepting another owner’s id", async () => {
    auth.getUser.mockResolvedValue({ data: { user } });
    saveDetails.mockRejectedValueOnce(new Error("Temporary outage"));
    const failed = await createWorkspaceAction(initial, details());
    expect(failed.createdWorkspaceId).toBeTruthy();
    expect(failed.error).toContain("workspace is ready");
    const wrongOwner = await createWorkspaceAction({ ...failed, createdWorkspaceId: "not-my-workspace" }, details());
    expect(wrongOwner.error).toContain("access");
    expect(saveDetails).toHaveBeenCalledTimes(1);
    await expect(createWorkspaceAction(failed, details())).rejects.toThrow("redirect /app");
    expect(await repository.listUserTenants(user.id)).toHaveLength(1);
    expect(saveDetails).toHaveBeenCalledTimes(2);
  });

  it("does not modify an existing account when signup returns a concealed identity", async () => {
    auth.signUp.mockResolvedValueOnce({ data: { user: { ...user, identities: [] } }, error: null });
    expect(await signUpAction(initial, registration())).toEqual({ error: null, confirmationFor: email });
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it("handles a taken username before contacting auth and keeps redirect targets internal", async () => {
    profile = { id: user.id, email };
    expect((await signUpAction(initial, registration())).error).toContain("taken");
    expect(auth.signUp).not.toHaveBeenCalled();
    expect(safeNextPath("/login?next=/login")).toBe("/app");
    expect(safeNextPath("//elsewhere.example")).toBe("/app");
    profile = null;
    auth.signUp.mockResolvedValueOnce({ data: { user, session: {} } });
    await expect(signUpAction(initial, registration())).rejects.toThrow("redirect /app/setup");
  });

  it("lets an unconfirmed user resend without exposing the username’s email", async () => {
    profile = { id: user.id, email };
    auth.signInWithPassword.mockResolvedValue({ error: { code: "email_not_confirmed" } });
    const body = form({ identifier: "Alex.Shop", password, next: "//outside.example" });
    expect(await signInWithPasswordAction(initial, body)).toEqual({ error: null, confirmationFor: "Alex.Shop" });
    auth.resend.mockResolvedValue({ error: null });
    const result = await resendConfirmationAction(initial, body);
    expect(result.notice).toBeTruthy();
    expect(result.notice).not.toContain(email);
    expect(auth.resend).toHaveBeenCalledWith({
      type: "signup", email, options: { emailRedirectTo: origin + "/auth/callback?next=%2Fapp" },
    });
  });
});

describe("password recovery", () => {
  it("sends a reset link, verifies a recovery token and saves a matching password", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    const result = await requestPasswordResetAction(initial, form({ identifier: email, next: "/admin" }));
    expect(result.notice).toBeTruthy();
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(email, {
      redirectTo: origin + "/auth/callback?next=%2Flogin%2Freset",
    });
    const response = await confirm(new Request(origin + "/auth/confirm?type=recovery&token_hash=sample&next=/app"));
    expect(response.headers.get("location")).toBe(origin + "/login/reset");
    auth.updateUser.mockResolvedValue({ error: null });
    await expect(updatePasswordAction(initial, form({ password, confirm: password }))).rejects.toThrow("redirect /app");
    expect(auth.updateUser).toHaveBeenCalledWith({ password });
  });

  it("accepts a same-browser callback and routes expired recovery links back to reset", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: null });
    const ok = await callback(new Request(origin + "/auth/callback?code=test-code&next=/login/reset"));
    expect(ok.headers.get("location")).toBe(origin + "/login/reset");
    const expired = await callback(new Request(origin + "/auth/callback?error=access_denied&next=/login/reset"));
    expect(expired.headers.get("location")).toBe(origin + "/login?error=reset");
    const signup = await callback(new Request(origin + "/auth/callback?error=access_denied&error_code=otp_expired"));
    expect(signup.headers.get("location")).toBe(origin + "/login?error=link");
    const missing = await confirm(new Request(origin + "/auth/confirm?type=recovery"));
    expect(missing.headers.get("location")).toBe(origin + "/login?error=reset");
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it("does not report success when delivery fails or reveal addresses for unknown usernames", async () => {
    const unknown = await requestPasswordResetAction(initial, form({ identifier: "missing" }));
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: null });
    expect(await requestPasswordResetAction(initial, form({ identifier: "known@example.test" }))).toEqual(unknown);
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { code: "email_address_not_authorized" } });
    expect((await requestPasswordResetAction(initial, form({ identifier: "blocked@example.test" }))).error)
      .toContain("couldn’t send");
    auth.resend.mockRejectedValueOnce(new Error("network failure"));
    expect((await resendConfirmationAction(initial, form({ identifier: "offline@example.test" }))).error)
      .toContain("couldn’t send");
  });

  it("blocks mismatched passwords and expired sessions", async () => {
    expect((await updatePasswordAction(initial, form({ password, confirm: "mismatch" }))).error).toContain("match");
    expect((await updatePasswordAction(initial, form({ password, confirm: password }))).resetExpired).toBe(true);
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("offers another reset link when an active session needs new verification", async () => {
    auth.getUser.mockResolvedValue({ data: { user } });
    auth.updateUser.mockResolvedValueOnce({ error: { code: "reauthentication_needed" } });
    expect((await updatePasswordAction(initial, form({ password, confirm: password }))).resetExpired).toBe(true);
  });
});
