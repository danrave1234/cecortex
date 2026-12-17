import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryFoundationRepository } from "../src/memory-repository.js";
import { SupabaseFoundationRepository } from "../src/supabase-repository.js";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const migrations = [
  "20261208000100_phase1_foundation.sql",
  "20261208000200_phase2_events_and_ai_routing.sql",
  "20261209000200_security_hardening.sql",
  "20261209000600_workspace_voice_and_model.sql",
  "20261209000900_production_hardening.sql",
  "20261209001000_prepaid_credits.sql",
  "20261212000200_create_first_workspace.sql",
];

describe("first workspace provisioning in Postgres", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create schema auth;
      grant usage on schema auth to anon, authenticated, service_role;
      create table auth.users (
        id uuid primary key, email text unique not null,
        raw_app_meta_data jsonb not null default '{}'::jsonb,
        raw_user_meta_data jsonb not null default '{}'::jsonb
      );
      create function auth.uid() returns uuid language sql stable as $$ select null::uuid; $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb; $$;
    `);
    for (const name of migrations) {
      await db.exec(readFileSync(new URL("../../../supabase/migrations/" + name, import.meta.url), "utf8"));
    }
    await db.exec(`
      insert into auth.users(id, email) values ('${owner}', 'owner@example.test'), ('${other}', 'other@example.test');
      -- Fail only the final insert, after the quota trigger has already granted credits.
      alter table public.user_delivery_preferences add constraint fail_after_credit check (timezone <> 'Test/Fail');
      set role service_role;
    `);
  }, 30_000);
  afterAll(async () => { await db.close(); });

  async function create(id: string, slug: string, timezone = "Asia/Manila") {
    const result = await db.query<{ id: string | null }>(
      `select public.create_first_workspace($1, $2, 'Alex Shop', 'brokerage', $3, 'USD', 'Alex Shop', 'Cece') as id`,
      [id, slug, timezone],
    );
    return result.rows[0]!.id;
  }

  it("denies calls from anonymous browsers and signed-in clients", async () => {
    try {
      for (const role of ["anon", "authenticated"]) {
        await db.exec(`set role ${role}`);
        await expect(create(owner, "blocked")).rejects.toThrow(/permission denied for function/);
      }
    } finally {
      await db.exec("set role service_role");
    }
  });

  it("rolls back the grant, owner, settings and tenant when the last write fails", async () => {
    const counts = () => db.query(`
      select (select count(*) from public.tenants) as tenants,
             (select count(*) from public.tenant_memberships) as members,
             (select count(*) from public.tenant_branding) as brands,
             (select count(*) from public.tenant_assistant_settings) as assistants,
             (select count(*) from public.tenant_ai_routing_settings) as routing,
             (select count(*) from public.tenant_quotas) as quotas,
             (select count(*) from public.credit_grants) as grants`);
    const before = await counts();
    await expect(create(other, "second-shop", "Test/Fail")).rejects.toThrow(/fail_after_credit/);
    expect((await counts()).rows).toEqual(before.rows);
    expect(await create(other, "second-shop")).toBeTruthy();
  });

  it("creates one complete workspace and a single 25-credit grant across duplicate submissions", async () => {
    // Exercise the actual web repository binding against the function's named arguments.
    const client = {
      async rpc(name: string, args: Record<string, string>) {
        expect(name).toBe("create_first_workspace");
        const keys = Object.keys(args);
        const parameters = keys.map((key, index) => `${key} => $${index + 1}`).join(", ");
        const result = await db.query<{ id: string | null }>(
          `select public.create_first_workspace(${parameters}) as id`, Object.values(args),
        );
        return { data: result.rows[0]!.id, error: null };
      },
    } as unknown as SupabaseClient;
    const repository = new SupabaseFoundationRepository(client);
    const provision = (slug: string) => repository.createFirstWorkspace(owner, {
      slug, name: "Alex Shop", tenantType: "brokerage", productName: "Alex Shop",
      assistantName: "Cece", defaultCurrency: "USD", defaultTimezone: "Asia/Manila",
    });
    const id = await provision("alex-shop");
    expect(id).toBeTruthy();
    expect(await provision("another-slug")).toBeNull();
    const rows = await db.query(`
      select t.id, m.role, m.status, b.product_name, a.assistant_name, q.plan_tier,
             p.timezone, g.credits::int as credits, g.reason
      from public.tenants t
      join public.tenant_memberships m on m.tenant_id = t.id
      join public.tenant_branding b on b.tenant_id = t.id
      join public.tenant_assistant_settings a on a.tenant_id = t.id
      join public.tenant_quotas q on q.tenant_id = t.id
      join public.user_delivery_preferences p on p.tenant_id = t.id and p.user_id = m.user_id
      join public.credit_grants g on g.tenant_id = t.id
      where m.user_id = $1`, [owner]);
    expect(rows.rows).toEqual([{
      id, role: "owner", status: "active", product_name: "Alex Shop", assistant_name: "Cece",
      plan_tier: "starter", timezone: "Asia/Manila", credits: 25, reason: "Starter credits",
    }]);
  });
});

describe("web signup during a rolling release", () => {
  const input = {
    slug: "alex-shop-123456", name: "Alex Shop", tenantType: "brokerage", productName: "Alex Shop",
    assistantName: "Cece", defaultCurrency: "USD", defaultTimezone: "Asia/Manila",
  } as const;

  function setup(code: string, message = "function public.create_first_workspace(uuid, text) does not exist") {
    const lookup = vi.fn().mockResolvedValue({ data: [], error: null });
    const from = vi.fn((table: string) => {
      expect(table).toBe("tenant_memberships");
      const filters: Record<string, string> = {};
      const query = {
        select(columns: string) { expect(columns).toBe("tenant_id"); return query; },
        eq(column: string, value: string) { filters[column] = value; return query; },
        limit(count: number) { return lookup(filters, count); },
      };
      return query;
    });
    const client = { rpc: async () => ({ data: null, error: { code, message } }), from };
    const repository = new SupabaseFoundationRepository(client as unknown as SupabaseClient);
    const memory = new MemoryFoundationRepository();
    const write = vi.spyOn(repository, "createTenantWorkspace").mockImplementation(
      (userId, values) => memory.createTenantWorkspace(userId, values),
    );
    return { repository, from, lookup, write, memory };
  }

  it.each(["PGRST202", "42883"])("keeps signup working for a missing RPC (%s) and checks active membership", async (code) => {
    const { repository, lookup, write, memory } = setup(code);
    const id = await repository.createFirstWorkspace(owner, input);
    expect(lookup).toHaveBeenCalledWith({ user_id: owner, status: "active" }, 1);
    expect(id).toBeTruthy();
    expect(write).toHaveBeenCalledWith(owner, { ...input, slug: expect.stringMatching(/^workspace-[a-f0-9]{32}$/) });
    expect(await memory.getMembership(id!, owner)).toMatchObject({ role: "owner", status: "active" });
    lookup.mockResolvedValueOnce({ data: [{ tenant_id: id }], error: null });
    expect(await repository.createFirstWorkspace(owner, input)).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("uses one unique slug for concurrent submissions even with different business names", async () => {
    const { repository, memory } = setup("PGRST202");
    await memory.ensureProfile({ id: owner, email: "owner@example.test" });
    const results = await Promise.allSettled([
      repository.createFirstWorkspace(owner, input),
      repository.createFirstWorkspace(owner, { ...input, name: "Another Shop", slug: "another-shop" }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
    expect(await memory.listUserTenants(owner)).toHaveLength(1);
    expect(await repository.createFirstWorkspace(other, input)).toBeTruthy();
    expect(await memory.listUserTenants(other)).toHaveLength(1);
  });

  it("does not provision after a membership lookup failure", async () => {
    const { repository, lookup, write } = setup("PGRST202");
    lookup.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "permission denied" } });
    await expect(repository.createFirstWorkspace(owner, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ["42883", "function private.grant_credits() does not exist", "INTERNAL"],
    ["42501", "permission denied for function create_first_workspace", "FORBIDDEN"],
    ["23505", "duplicate", "CONFLICT"],
    ["40001", "transaction aborted", "TRANSIENT"],
    ["", "connection reset", "INTERNAL"],
  ])("does not retry an RPC failure through legacy writes (%s)", async (code, message, mapped) => {
    const { repository, from, write } = setup(code, message);
    await expect(repository.createFirstWorkspace(owner, input)).rejects.toMatchObject({ code: mapped });
    expect(from).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});
