import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migration = (name: string) =>
  readFileSync(path.resolve(__dirname, "../../../supabase/migrations", name), "utf8");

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

const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const AGENT_ID = "44444444-4444-4444-8444-444444444444";
const VIEWER_ID = "55555555-5555-4555-8555-555555555555";
const MANAGER_ID = "66666666-6666-4666-8666-666666666666";
const OUTSIDER_ID = "77777777-7777-4777-8777-777777777777";
const TENANT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("Direct client writes cannot exceed what the API allows (real Postgres via PGlite)", () => {
  let db: PGlite;

  /** Runs `fn` as a signed-in user, the way PostgREST would, and always rolls back so tests stay independent. */
  async function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    await db.exec("begin;");
    try {
      await db.exec("set local role authenticated;");
      await db.query("select set_config('request.jwt.claim.sub', $1, true);", [userId]);
      return await fn();
    } finally {
      await db.exec("rollback;");
    }
  }

  /**
   * One statement inside its own savepoint. Postgres aborts the whole transaction on an error,
   * so without this a rejection that a test expects would make every later statement fail too.
   */
  async function q(sql: string, params: unknown[] = []) {
    await db.exec("savepoint statement;");
    try {
      const result = await db.query<Record<string, unknown>>(sql, params);
      await db.exec("release savepoint statement;");
      return result;
    } catch (error) {
      await db.exec("rollback to savepoint statement;");
      throw error;
    }
  }

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SUPABASE_AUTH_HARNESS_SQL);
    await db.exec(migration("20261208000100_phase1_foundation.sql"));
    await db.exec(migration("20261208000200_phase2_events_and_ai_routing.sql"));
    await db.exec(migration("20261209000200_security_hardening.sql"));

    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data) values
        ('${OWNER_ID}', 'elena@harborstone.realty', '{"full_name":"Elena Vance"}'::jsonb),
        ('${ADMIN_ID}', 'admin@harborstone.realty', '{"full_name":"Alex Admin"}'::jsonb),
        ('${MANAGER_ID}', 'manager@harborstone.realty', '{"full_name":"Mina Manager"}'::jsonb),
        ('${AGENT_ID}', 'agent@harborstone.realty', '{"full_name":"Marco Agent"}'::jsonb),
        ('${VIEWER_ID}', 'viewer@harborstone.realty', '{"full_name":"Sophia Viewer"}'::jsonb),
        ('${OUTSIDER_ID}', 'outsider@elsewhere.example', '{"full_name":"Olive Outsider"}'::jsonb);

      insert into public.tenants (id, slug, name, tenant_type, created_by) values
        ('${TENANT_ID}', 'harborstone', 'Harborstone Realty', 'brokerage', '${OWNER_ID}');

      insert into public.tenant_memberships (tenant_id, user_id, role, status, joined_at, granted_permissions, revoked_permissions) values
        ('${TENANT_ID}', '${OWNER_ID}', 'owner', 'active', now(), '{}', '{}'),
        ('${TENANT_ID}', '${ADMIN_ID}', 'admin', 'active', now(), '{}', '{}'),
        ('${TENANT_ID}', '${MANAGER_ID}', 'manager', 'active', now(), '{members:manage}', '{}'),
        ('${TENANT_ID}', '${AGENT_ID}', 'agent', 'active', now(), '{}', '{leads:write}'),
        ('${TENANT_ID}', '${VIEWER_ID}', 'viewer', 'active', now(), '{}', '{}');

      insert into public.tenant_branding (tenant_id, product_name, custom_domain, custom_domain_verified_at) values
        ('${TENANT_ID}', 'Harborstone Concierge', 'app.harborstone.realty', now());

      insert into public.user_delivery_preferences (tenant_id, user_id, timezone) values
        ('${TENANT_ID}', '${AGENT_ID}', 'America/New_York');
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  const setRole = (userId: string, role: string) =>
    q(
      `update public.tenant_memberships set role = $3 where tenant_id = $1 and user_id = $2 returning role;`,
      [TENANT_ID, userId, role],
    );

  it("stops a member who can manage members from promoting themselves", async () => {
    await asUser(MANAGER_ID, async () => {
      await expect(setRole(MANAGER_ID, "admin")).rejects.toThrow(/change their own role/i);
    });
  });

  it("stops promotion to the actor's own level or above, and managing a peer or senior", async () => {
    await asUser(MANAGER_ID, async () => {
      await expect(setRole(VIEWER_ID, "manager")).rejects.toThrow(/at or above your own/i);
      await expect(setRole(VIEWER_ID, "admin")).rejects.toThrow(/at or above your own/i);
      await expect(setRole(ADMIN_ID, "viewer")).rejects.toThrow(/at or above your own role/i);
    });
    await asUser(ADMIN_ID, async () => {
      await expect(setRole(AGENT_ID, "admin")).rejects.toThrow(/at or above your own/i);
    });
  });

  it("still allows a legitimate change below the actor's level, and anything by the owner", async () => {
    await asUser(MANAGER_ID, async () => {
      expect((await setRole(VIEWER_ID, "agent")).rows).toEqual([{ role: "agent" }]);
    });
    await asUser(ADMIN_ID, async () => {
      expect((await setRole(AGENT_ID, "manager")).rows).toEqual([{ role: "manager" }]);
    });
    await asUser(OWNER_ID, async () => {
      expect((await setRole(AGENT_ID, "admin")).rows).toEqual([{ role: "admin" }]);
    });
  });

  it("stops granting, or lifting the revocation of, a permission the actor does not hold", async () => {
    await asUser(MANAGER_ID, async () => {
      // A manager holds leads:write but not branding:manage.
      await expect(
        q(
          `update public.tenant_memberships set granted_permissions = '{branding:manage}' where tenant_id = $1 and user_id = $2;`,
          [TENANT_ID, VIEWER_ID],
        ),
      ).rejects.toThrow(/do not hold/i);

      // Granting something the manager holds is allowed.
      const allowed = await q(
        `update public.tenant_memberships set granted_permissions = '{leads:write}' where tenant_id = $1 and user_id = $2 returning granted_permissions;`,
        [TENANT_ID, VIEWER_ID],
      );
      expect(allowed.rows.length).toBe(1);
    });

    // Lifting a revocation gives the permission back, so it needs the same standing as a grant.
    await db.exec(
      `update public.tenant_memberships set revoked_permissions = '{branding:manage}' where tenant_id = '${TENANT_ID}' and user_id = '${VIEWER_ID}';`,
    );
    try {
      await asUser(MANAGER_ID, async () => {
        await expect(
          q(
            `update public.tenant_memberships set revoked_permissions = '{}' where tenant_id = $1 and user_id = $2;`,
            [TENANT_ID, VIEWER_ID],
          ),
        ).rejects.toThrow(/do not hold/i);
      });
      await asUser(ADMIN_ID, async () => {
        const restored = await q(
          `update public.tenant_memberships set revoked_permissions = '{}' where tenant_id = $1 and user_id = $2 returning revoked_permissions;`,
          [TENANT_ID, VIEWER_ID],
        );
        expect(restored.rows).toEqual([{ revoked_permissions: [] }]);
      });
    } finally {
      await db.exec(
        `update public.tenant_memberships set revoked_permissions = '{}' where tenant_id = '${TENANT_ID}' and user_id = '${VIEWER_ID}';`,
      );
    }
  });

  it("applies the same level rule to invitations and records the real inviter", async () => {
    const invite = (role: string, invitedBy: string, hash: string) =>
      q(
        `insert into public.tenant_invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
         values ($1, $2, $3, $4, $5, now() + interval '2 days') returning role;`,
        [TENANT_ID, `${hash}@example.com`, role, hash, invitedBy],
      );

    await asUser(ADMIN_ID, async () => {
      await expect(invite("admin", ADMIN_ID, "hash-admin")).rejects.toThrow(/at or above your own/i);
      await expect(invite("owner", ADMIN_ID, "hash-owner")).rejects.toThrow(/at or above your own/i);
      await expect(invite("agent", OWNER_ID, "hash-spoof")).rejects.toThrow(/sent by the caller/i);
      expect((await invite("agent", ADMIN_ID, "hash-agent")).rows).toEqual([{ role: "agent" }]);
    });
    await asUser(OWNER_ID, async () => {
      expect((await invite("admin", OWNER_ID, "hash-owner-admin")).rows).toEqual([{ role: "admin" }]);
    });
  });

  it("keeps the plan type and creator of a workspace out of client hands", async () => {
    await asUser(OWNER_ID, async () => {
      await expect(
        q(`update public.tenants set tenant_type = 'independent_agent' where id = $1;`, [TENANT_ID]),
      ).rejects.toThrow(/Tenant type changes require/i);
      await expect(
        q(`update public.tenants set created_by = $2 where id = $1;`, [TENANT_ID, ADMIN_ID]),
      ).rejects.toThrow(/creator cannot be changed/i);
      const rename = await q(
        `update public.tenants set name = 'Harborstone Group' where id = $1 returning name;`,
        [TENANT_ID],
      );
      expect(rename.rows).toEqual([{ name: "Harborstone Group" }]);
    });
  });

  it("does not let a client mark a custom domain as verified", async () => {
    await asUser(ADMIN_ID, async () => {
      await expect(
        q(
          `update public.tenant_branding set custom_domain_verified_at = now() + interval '1 day' where tenant_id = $1;`,
          [TENANT_ID],
        ),
      ).rejects.toThrow(/verification requires/i);

      // Pointing at a new domain clears the old verification, even when the client tries to keep it.
      const changed = await q(
        `update public.tenant_branding set custom_domain = 'app.someone-else.example', custom_domain_verified_at = now()
         where tenant_id = $1 returning custom_domain, custom_domain_verified_at;`,
        [TENANT_ID],
      );
      expect(changed.rows).toEqual([
        { custom_domain: "app.someone-else.example", custom_domain_verified_at: null },
      ]);
    });
  });

  it("keeps a profile's email equal to the account's email", async () => {
    await asUser(AGENT_ID, async () => {
      const updated = await q(
        `update public.profiles set email = 'elena@harborstone.realty', full_name = 'Marco A.' where id = $1 returning email, full_name;`,
        [AGENT_ID],
      );
      expect(updated.rows).toEqual([{ email: "agent@harborstone.realty", full_name: "Marco A." }]);
    });
  });

  it("lets only the member decide what the assistant may do on their calls", async () => {
    await asUser(ADMIN_ID, async () => {
      await expect(
        q(
          `update public.user_delivery_preferences
           set call_action_permissions = '{"send_customer_reply": "pre_authorized"}'::jsonb
           where tenant_id = $1 and user_id = $2;`,
          [TENANT_ID, AGENT_ID],
        ),
      ).rejects.toThrow(/Only the member can change/i);

      // An admin may still adjust other settings for a member.
      const other = await q(
        `update public.user_delivery_preferences set call_cooldown_seconds = 900
         where tenant_id = $1 and user_id = $2 returning call_cooldown_seconds;`,
        [TENANT_ID, AGENT_ID],
      );
      expect(other.rows).toEqual([{ call_cooldown_seconds: 900 }]);

      // A row created for another member starts from the defaults, whatever was sent.
      const created = await q(
        `insert into public.user_delivery_preferences (tenant_id, user_id, call_action_permissions)
         values ($1, $2, '{"send_customer_reply": "pre_authorized"}'::jsonb)
         returning call_action_permissions ->> 'send_customer_reply' as send_reply;`,
        [TENANT_ID, VIEWER_ID],
      );
      expect(created.rows).toEqual([{ send_reply: "verbal_confirmation" }]);

      await expect(
        q(
          `insert into public.user_delivery_preferences (tenant_id, user_id) values ($1, $2);`,
          [TENANT_ID, OUTSIDER_ID],
        ),
      ).rejects.toThrow(/member of the workspace/i);
    });

    await asUser(AGENT_ID, async () => {
      const own = await q(
        `update public.user_delivery_preferences
         set call_action_permissions = jsonb_set(call_action_permissions, '{add_note}', '"verbal_confirmation"')
         where tenant_id = $1 and user_id = $2 returning call_action_permissions ->> 'add_note' as add_note;`,
        [TENANT_ID, AGENT_ID],
      );
      expect(own.rows).toEqual([{ add_note: "verbal_confirmation" }]);
    });
  });

  it("makes a new workspace's quota stop at its limits by default", async () => {
    const quota = await db.query(
      `insert into public.tenant_quotas (tenant_id) values ($1) returning hard_stop_on_limit;`,
      [TENANT_ID],
    );
    expect(quota.rows).toEqual([{ hard_stop_on_limit: true }]);
  });
});
