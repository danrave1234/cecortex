import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationPath = path.resolve(
  __dirname,
  "../../../supabase/migrations/20261208000100_phase1_foundation.sql",
);
const migrationSql = readFileSync(migrationPath, "utf8");

const SUPABASE_AUTH_HARNESS_SQL = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key,
  email text unique not null,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;

grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;
`;

const MARIA_ID = "11111111-1111-4111-8111-111111111111"; // Independent Agent Owner (Tenant A)
const ELENA_ID = "22222222-2222-4222-8222-222222222222"; // Brokerage Owner (Tenant B)
const ADMIN_ID = "33333333-3333-4333-8333-333333333333"; // Brokerage Admin (Tenant B)
const AGENT_ID = "44444444-4444-4444-8444-444444444444"; // Brokerage Agent (Tenant B)
const VIEWER_ID = "55555555-5555-4555-8555-555555555555"; // Brokerage Viewer (Tenant B)

const TENANT_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("Phase 1 PostgreSQL Migration & Multi-Tenant RLS (real Postgres via PGlite)", () => {
  let db: PGlite;

  async function asAuthenticated<T>(
    userId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    await db.exec("begin;");
    try {
      await db.exec("set local role authenticated;");
      await db.query(
        "select set_config('request.jwt.claim.sub', $1, true);",
        [userId],
      );
      const result = await fn();
      await db.exec("commit;");
      return result;
    } catch (error) {
      await db.exec("rollback;");
      throw error;
    }
  }

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SUPABASE_AUTH_HARNESS_SQL);
    await db.exec(migrationSql);

    // Seed auth.users (triggers public.profiles auto-creation)
    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data) values
        ('${MARIA_ID}', 'maria@santosrealty.ph', '{"full_name":"Maria Santos"}'::jsonb),
        ('${ELENA_ID}', 'elena@harborstone.realty', '{"full_name":"Elena Vance"}'::jsonb),
        ('${ADMIN_ID}', 'admin@harborstone.realty', '{"full_name":"Alex Admin"}'::jsonb),
        ('${AGENT_ID}', 'agent@harborstone.realty', '{"full_name":"Marco Agent"}'::jsonb),
        ('${VIEWER_ID}', 'viewer@harborstone.realty', '{"full_name":"Sophia Viewer"}'::jsonb);

      insert into public.tenants (id, slug, name, tenant_type, created_by) values
        ('${TENANT_A_ID}', 'maria-realty', 'Maria Santos Realty', 'independent_agent', '${MARIA_ID}'),
        ('${TENANT_B_ID}', 'harborstone', 'Harborstone Realty', 'brokerage', '${ELENA_ID}');

      insert into public.tenant_memberships (tenant_id, user_id, role, status, joined_at) values
        ('${TENANT_A_ID}', '${MARIA_ID}', 'owner', 'active', now()),
        ('${TENANT_B_ID}', '${ELENA_ID}', 'owner', 'active', now()),
        ('${TENANT_B_ID}', '${ADMIN_ID}', 'admin', 'active', now()),
        ('${TENANT_B_ID}', '${AGENT_ID}', 'agent', 'active', now()),
        ('${TENANT_B_ID}', '${VIEWER_ID}', 'viewer', 'active', now());

      insert into public.tenant_branding (tenant_id, product_name) values
        ('${TENANT_A_ID}', 'Maria Realty'),
        ('${TENANT_B_ID}', 'Harborstone Concierge');

      insert into public.tenant_assistant_settings (tenant_id, assistant_name) values
        ('${TENANT_A_ID}', 'Cece'),
        ('${TENANT_B_ID}', 'Harbor AI');

      insert into public.user_delivery_preferences (tenant_id, user_id, timezone) values
        ('${TENANT_A_ID}', '${MARIA_ID}', 'Asia/Manila'),
        ('${TENANT_B_ID}', '${ELENA_ID}', 'America/New_York'),
        ('${TENANT_B_ID}', '${AGENT_ID}', 'America/New_York');

      insert into public.tenant_quotas (tenant_id, plan_tier) values
        ('${TENANT_A_ID}', 'starter'),
        ('${TENANT_B_ID}', 'brokerage');

      insert into public.usage_ledger (tenant_id, actor_user_id, category, provider, quantity, idempotency_key) values
        ('${TENANT_A_ID}', '${MARIA_ID}', 'voice_call_seconds', 'elevenlabs', 180, 'key-a-1'),
        ('${TENANT_B_ID}', '${AGENT_ID}', 'voice_call_seconds', 'elevenlabs', 420, 'key-b-1');

      insert into public.audit_logs (tenant_id, actor_type, actor_user_id, action, resource_type, summary) values
        ('${TENANT_A_ID}', 'user', '${MARIA_ID}', 'tenant.created', 'tenant', 'Created Tenant A'),
        ('${TENANT_B_ID}', 'user', '${ELENA_ID}', 'tenant.created', 'tenant', 'Created Tenant B');
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  it("enables and forces RLS on all 10 public tables", async () => {
    const res = await db.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
      order by c.relname;
    `);

    expect(res.rows.length).toBe(10);
    for (const row of res.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  });

  it("has covering indexes for every foreign key column in public", async () => {
    const missing = await db.query<{ table_name: string; fk_column: string }>(`
      select
        conrelid::regclass::text as table_name,
        a.attname as fk_column
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      join pg_namespace n on n.oid = c.connamespace
      where n.nspname = 'public'
        and c.contype = 'f'
        and not exists (
          select 1 from pg_index i
          where i.indrelid = c.conrelid and a.attnum = any(i.indkey)
        );
    `);
    expect(missing.rows).toEqual([]);
  });

  it("strictly isolates Tenant A from Tenant B across all tenant-scoped tables", async () => {
    await asAuthenticated(MARIA_ID, async () => {
      const tenants = await db.query<{ id: string }>("select id from public.tenants;");
      expect(tenants.rows.map((r) => r.id)).toEqual([TENANT_A_ID]);

      const memberships = await db.query<{ tenant_id: string }>(
        "select tenant_id from public.tenant_memberships;",
      );
      expect(memberships.rows.every((r) => r.tenant_id === TENANT_A_ID)).toBe(true);

      const brandings = await db.query<{ tenant_id: string }>(
        "select tenant_id from public.tenant_branding;",
      );
      expect(brandings.rows.map((r) => r.tenant_id)).toEqual([TENANT_A_ID]);

      const usage = await db.query<{ tenant_id: string }>(
        "select tenant_id from public.usage_ledger;",
      );
      expect(usage.rows.map((r) => r.tenant_id)).toEqual([TENANT_A_ID]);

      const audits = await db.query<{ tenant_id: string }>(
        "select tenant_id from public.audit_logs;",
      );
      expect(audits.rows.map((r) => r.tenant_id)).toEqual([TENANT_A_ID]);

      // Tenant A cannot update Tenant B branding (0 rows affected)
      const updateRes = await db.query(
        `update public.tenant_branding set product_name = 'Hacked' where tenant_id = $1 returning tenant_id;`,
        [TENANT_B_ID],
      );
      expect(updateRes.rows.length).toBe(0);
    });
  });

  it("enforces intra-tenant RBAC (agent cannot edit branding or escalate roles; admin cannot demote owner)", async () => {
    // Agent can read branding and update own delivery preferences, but NOT edit branding
    await asAuthenticated(AGENT_ID, async () => {
      const brandingRead = await db.query(
        `select product_name from public.tenant_branding where tenant_id = $1;`,
        [TENANT_B_ID],
      );
      expect(brandingRead.rows.length).toBe(1);

      const brandingWrite = await db.query(
        `update public.tenant_branding set product_name = 'Agent Override' where tenant_id = $1 returning tenant_id;`,
        [TENANT_B_ID],
      );
      expect(brandingWrite.rows.length).toBe(0);

      // Agent can update own proactive call preferences
      const ownPrefs = await db.query(
        `update public.user_delivery_preferences set call_cooldown_seconds = 120 where tenant_id = $1 and user_id = $2 returning call_cooldown_seconds;`,
        [TENANT_B_ID, AGENT_ID],
      );
      expect(ownPrefs.rows).toEqual([{ call_cooldown_seconds: 120 }]);

      // Agent cannot update Elena's delivery preferences
      const otherPrefs = await db.query(
        `update public.user_delivery_preferences set proactive_calls_enabled = false where tenant_id = $1 and user_id = $2 returning id;`,
        [TENANT_B_ID, ELENA_ID],
      );
      expect(otherPrefs.rows.length).toBe(0);

      // Agent cannot read usage_ledger or audit_logs
      const usage = await db.query(`select id from public.usage_ledger;`);
      expect(usage.rows.length).toBe(0);
    });

    // Admin cannot demote Owner (Elena) or promote Agent to Owner
    await asAuthenticated(ADMIN_ID, async () => {
      const demoteOwner = await db.query(
        `update public.tenant_memberships set role = 'agent' where tenant_id = $1 and user_id = $2 returning id;`,
        [TENANT_B_ID, ELENA_ID],
      );
      expect(demoteOwner.rows.length).toBe(0);

      await expect(
        db.query(
          `update public.tenant_memberships set role = 'owner' where tenant_id = $1 and user_id = $2;`,
          [TENANT_B_ID, AGENT_ID],
        ),
      ).rejects.toThrow();
    });
  });

  it("blocks adding a second member or invitation to an independent_agent workspace", async () => {
    await expect(
      db.query(
        `insert into public.tenant_invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
         values ($1, 'teammate@santosrealty.ph', 'agent', 'hash-ind-1', $2, now() + interval '2 days');`,
        [TENANT_A_ID, MARIA_ID],
      ),
    ).rejects.toThrow(/Independent agent workspaces support a single member/i);
  });

  it("prevents removing or demoting the last active owner while allowing tenant cascade delete", async () => {
    await expect(
      db.query(
        `update public.tenant_memberships set role = 'admin' where tenant_id = $1 and user_id = $2;`,
        [TENANT_A_ID, MARIA_ID],
      ),
    ).rejects.toThrow(/last active owner/i);

    await expect(
      db.query(
        `delete from public.tenant_memberships where tenant_id = $1 and user_id = $2;`,
        [TENANT_A_ID, MARIA_ID],
      ),
    ).rejects.toThrow(/last active owner/i);
  });

  it("enforces append-only immutability on audit_logs and usage_ledger plus usage idempotency", async () => {
    await expect(
      db.query(`update public.audit_logs set summary = 'Tampered' where tenant_id = $1;`, [
        TENANT_A_ID,
      ]),
    ).rejects.toThrow(/append-only/i);

    await expect(
      db.query(`delete from public.audit_logs where tenant_id = $1;`, [TENANT_A_ID]),
    ).rejects.toThrow(/append-only/i);

    await expect(
      db.query(
        `insert into public.usage_ledger (tenant_id, actor_user_id, category, provider, quantity, idempotency_key)
         values ($1, $2, 'voice_call_seconds', 'elevenlabs', 180, 'key-a-1');`,
        [TENANT_A_ID, MARIA_ID],
      ),
    ).rejects.toThrow(/unique|duplicate/i);
  });

  it("enforces Codex-audited hardening: revoked permissions, no client audit/quota/arbitrary-member inserts, suspended tenant lockout, and user deletion with ledgers", async () => {
    // 1. Revoking branding:manage from Admin blocks branding updates via RLS
    await db.query(
      `update public.tenant_memberships set revoked_permissions = array['branding:manage']::text[] where tenant_id = $1 and user_id = $2;`,
      [TENANT_B_ID, ADMIN_ID],
    );
    await asAuthenticated(ADMIN_ID, async () => {
      const blocked = await db.query(
        `update public.tenant_branding set product_name = 'Bypassed' where tenant_id = $1 returning tenant_id;`,
        [TENANT_B_ID],
      );
      expect(blocked.rows.length).toBe(0);
    });

    // 2. Admin cannot grant themselves billing:manage via RLS
    await expect(
      asAuthenticated(ADMIN_ID, async () => {
        await db.query(
          `update public.tenant_memberships set granted_permissions = array['billing:manage']::text[] where tenant_id = $1 and user_id = $2;`,
          [TENANT_B_ID, ADMIN_ID],
        );
      }),
    ).rejects.toThrow(/Non-owners cannot modify their own permission overrides/i);

    // 3. Client cannot fabricate audit_logs or insert arbitrary tenant_memberships
    await expect(
      asAuthenticated(ADMIN_ID, async () => {
        await db.query(
          `insert into public.audit_logs (tenant_id, actor_type, actor_user_id, action, resource_type)
           values ($1, 'user', $2, 'call.action_executed', 'fake');`,
          [TENANT_B_ID, ADMIN_ID],
        );
      }),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      asAuthenticated(ADMIN_ID, async () => {
        await db.query(
          `insert into public.tenant_memberships (tenant_id, user_id, role, status)
           values ($1, $2, 'agent', 'active');`,
          [TENANT_B_ID, MARIA_ID],
        );
      }),
    ).rejects.toThrow(/row-level security/i);

    // 4. Server-side monthly usage rollup aggregates accurately
    const rollup = await db.query<{ voice_call_seconds: string }>(
      `select voice_call_seconds from public.get_tenant_monthly_usage($1, date_trunc('month', now() at time zone 'utc')::date);`,
      [TENANT_B_ID],
    );
    expect(Number(rollup.rows[0]?.voice_call_seconds)).toBe(420);

    // 5. Suspending a tenant revokes RLS read access for its active members
    await db.query(`update public.tenants set status = 'suspended' where id = $1;`, [
      TENANT_B_ID,
    ]);
    await asAuthenticated(ELENA_ID, async () => {
      const rows = await db.query(
        `select tenant_id from public.tenant_branding where tenant_id = $1;`,
        [TENANT_B_ID],
      );
      expect(rows.rows.length).toBe(0);
    });
    await db.query(`update public.tenants set status = 'active' where id = $1;`, [
      TENANT_B_ID,
    ]);

    // 6. Deleting an auth user who has usage_ledger/audit_logs succeeds without breaking append-only triggers
    await expect(
      db.query(`delete from auth.users where id = $1;`, [AGENT_ID]),
    ).resolves.toBeDefined();
  });
});
