import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const user = "10000000-0000-4000-8000-000000000001";
const tenant = "20000000-0000-4000-8000-000000000002";
const digest = "a".repeat(64);

describe("Google action claims", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create table public.profiles (id uuid primary key, auto_actions jsonb);
      create table public.tenants (id uuid primary key, status text default 'active');
      create table public.tenant_memberships (tenant_id uuid, user_id uuid, status text);
      grant select on public.profiles, public.tenant_memberships, public.tenants to service_role;
      insert into public.profiles values ('${user}', '{"sendEmail":true,"saveDraft":true}');
      insert into public.tenants values ('${tenant}');
      insert into public.tenant_memberships values ('${tenant}','${user}','active');
    `);
    await db.exec(readFileSync(new URL("../../../supabase/migrations/20261213000100_google_action_approvals.sql", import.meta.url), "utf8"));
  }, 30000);
  afterAll(() => db.close());

  async function prepare(kind = "send", age = 15, allow = true) {
    const id = crypto.randomUUID();
    await db.query(`insert into public.google_action_approvals
      (id,user_id,tenant_id,kind,fingerprint,created_at,allow_auto)
      values ($1,$2,$3,$4,$5,now() - make_interval(secs => $6),$7)`, [id, user, tenant, kind, digest, age, allow]);
    return id;
  }
  async function claim(id: string, automatic: boolean, kind = "send", hash = digest, owner = user, workspace = tenant) {
    const result = await db.query<{ result: string }>(
      "select public.claim_google_action($1,$2,$3,$4,$5,$6) as result",
      [id, owner, workspace, kind, hash, automatic],
    );
    return result.rows[0]?.result;
  }
  it("hides records and execution from browser roles", async () => {
    const id = await prepare();
    for (const role of ["anon", "authenticated"]) {
      await db.exec("set role " + role);
      await expect(db.query("select * from public.google_action_approvals")).rejects.toThrow(/permission denied/);
      await expect(claim(id, false)).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    expect(await claim(id, false)).toBe("claimed");
    await db.exec("reset role");
  });
  it("binds actor, workspace, content and kind and never claims twice", async () => {
    const id = await prepare();
    expect(await claim(id, false, "send", digest, tenant)).toBe("invalid_approval");
    expect(await claim(id, false, "send", digest, user, user)).toBe("invalid_approval");
    expect(await claim(id, false, "send", "b".repeat(64))).toBe("invalid_approval");
    expect(await claim(id, false, "event")).toBe("invalid_approval");
    expect(await claim(id, true)).toBe("claimed");
    expect(await claim(id, false)).toBe("processing");
    await db.query("update public.google_action_approvals set state='confirmed',provider_id='receipt' where id=$1", [id]);
    expect(await claim(id, true)).toBe("confirmed");
  });
  it("rejects manual and automatic actions if the workspace has been suspended", async () => {
    const id = await prepare();
    await db.exec("update public.tenants set status='suspended'");
    try {
      expect(await claim(id, false)).toBe("invalid_approval");
      expect(await claim(id, true)).toBe("invalid_approval");
    } finally {
      await db.exec("update public.tenants set status='active'");
    }
  });
  it("requires the countdown, specific opt-in, current permission and an unexpired proposal", async () => {
    expect(await claim(await prepare("send", 0), true)).toBe("needs_review");
    expect(await claim(await prepare("send", 150), true)).toBe("needs_review");
    expect(await claim(await prepare("send", 15, false), true)).toBe("needs_review");
    expect(await claim(await prepare("send", 1801), false)).toBe("expired_approval");
    expect(await claim(await prepare("draft", 0), true, "draft")).toBe("claimed");
    const id = await prepare("event");
    expect(await claim(id, true, "event")).toBe("needs_review");
    expect(await claim(id, false, "event")).toBe("claimed");
    const revoked = await prepare();
    await db.exec("update public.profiles set auto_actions='{}'");
    expect(await claim(revoked, true)).toBe("needs_review");
    await db.exec("update public.tenant_memberships set status='inactive'");
    expect(await claim(revoked, false)).toBe("invalid_approval");
  });
});
