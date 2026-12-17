import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite/vector";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "../../../supabase/migrations");
const MIGRATIONS = [
  "20261208000100_phase1_foundation.sql",
  "20261208000200_phase2_events_and_ai_routing.sql",
  "20261209000100_tenant_memory_and_knowledge.sql",
  "20261212000100_forget_memory_revisions.sql",
].map((file) => readFileSync(path.join(migrationsDir, file), "utf8"));

// Same stand-ins for Supabase's auth schema and roles as rls-foundation.test.ts.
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

const MARIA_ID = "11111111-1111-4111-8111-111111111111"; // owner, tenant A
const ELENA_ID = "22222222-2222-4222-8222-222222222222"; // owner, tenant B
const AGENT_ID = "44444444-4444-4444-8444-444444444444"; // agent, tenant B (memory:read only)
const TENANT_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/** A 768-dimension vector pointing mostly along one axis, so similarity is predictable. */
function axisVector(axis: number, noiseAxis = (axis + 1) % 768): string {
  const values = new Array<number>(768).fill(0);
  values[axis] = 1;
  values[noiseAxis] = 0.1;
  return `[${values.join(",")}]`;
}

describe("Tenant memory and knowledge migration (real Postgres + pgvector via PGlite)", () => {
  let db: PGlite;

  async function asUser<T>(userId: string, activeTenantId: string | null, fn: () => Promise<T>): Promise<T> {
    await db.exec("begin;");
    try {
      await db.exec("set local role authenticated;");
      await db.query("select set_config('request.jwt.claim.sub', $1, true);", [userId]);
      const claims = { sub: userId, role: "authenticated", app_metadata: activeTenantId ? { active_tenant_id: activeTenantId } : {} };
      await db.query("select set_config('request.jwt.claims', $1, true);", [JSON.stringify(claims)]);
      const result = await fn();
      await db.exec("commit;");
      return result;
    } catch (error) {
      await db.exec("rollback;");
      throw error;
    }
  }

  async function asService<T>(fn: () => Promise<T>): Promise<T> {
    await db.exec("begin;");
    try {
      await db.exec("set local role service_role;");
      const result = await fn();
      await db.exec("commit;");
      return result;
    } catch (error) {
      await db.exec("rollback;");
      throw error;
    }
  }

  beforeAll(async () => {
    db = new PGlite({ extensions: { vector } });
    await db.exec(SUPABASE_AUTH_HARNESS_SQL);
    for (const sql of MIGRATIONS) await db.exec(sql);

    await db.exec(`
      insert into auth.users (id, email) values
        ('${MARIA_ID}', 'maria@example.test'),
        ('${ELENA_ID}', 'elena@example.test'),
        ('${AGENT_ID}', 'agent@example.test');
      insert into public.tenants (id, slug, name, tenant_type, created_by) values
        ('${TENANT_A_ID}', 'tenant-a', 'Tenant A', 'independent_agent', '${MARIA_ID}'),
        ('${TENANT_B_ID}', 'tenant-b', 'Tenant B', 'brokerage', '${ELENA_ID}');
      insert into public.tenant_memberships (tenant_id, user_id, role, status, joined_at) values
        ('${TENANT_A_ID}', '${MARIA_ID}', 'owner', 'active', now()),
        ('${TENANT_B_ID}', '${ELENA_ID}', 'owner', 'active', now()),
        ('${TENANT_B_ID}', '${AGENT_ID}', 'agent', 'active', now());

      insert into public.memory_facts (tenant_id, subject, category, fact, source, embedding, embedding_model) values
        ('${TENANT_A_ID}', 'Carlo Mendoza', 'budget', 'Cash buyer for the Oakwood unit, prefers afternoon viewings', 'user_said', '${axisVector(1)}', 'bge'),
        ('${TENANT_A_ID}', 'Hannah Lim', 'preference', 'Needs two parking slots before the Friday tour', 'user_said', '${axisVector(2)}', 'bge'),
        ('${TENANT_B_ID}', 'Carlo Mendoza', 'budget', 'TENANT B SECRET: Carlo pays by wire transfer', 'user_said', '${axisVector(1)}', 'bge');
    `);

    const doc = await db.query<{ id: string }>(
      `insert into public.knowledge_documents (tenant_id, title, page_count, content_hash)
       values ($1, 'Operations manual', 100, $2) returning id;`,
      [TENANT_A_ID, "a".repeat(64)],
    );
    const documentId = doc.rows[0]!.id;
    for (let page = 1; page <= 100; page++) {
      const content = page === 42 ? "Refund policy: refunds are issued within fourteen days of purchase." : `Page ${page} covers routine store operations.`;
      await db.query(
        `insert into public.knowledge_chunks (tenant_id, document_id, chunk_index, page_number, content, token_estimate)
         values ($1, $2, $3, $4, $5, $6);`,
        [TENANT_A_ID, documentId, page - 1, page, content, Math.ceil(content.length / 4)],
      );
    }
  });

  afterAll(async () => {
    await db.close();
  });

  it("forces RLS on the new tables and covers every foreign key with an index", async () => {
    const rls = await db.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in ('memory_facts', 'knowledge_documents', 'knowledge_chunks')
      order by c.relname;
    `);
    expect(rls.rows).toHaveLength(3);
    for (const row of rls.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }

    const missing = await db.query(`
      select conrelid::regclass::text as table_name, a.attname as fk_column
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      join pg_namespace n on n.oid = c.connamespace
      where n.nspname = 'public' and c.contype = 'f'
        and conrelid::regclass::text in ('memory_facts', 'knowledge_documents', 'knowledge_chunks')
        and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and a.attnum = any(i.indkey));
    `);
    expect(missing.rows).toEqual([]);
  });

  it("has no index type that spans tenants for similarity or text search", async () => {
    const indexes = await db.query<{ amname: string }>(`
      select am.amname
      from pg_index i
      join pg_class t on t.oid = i.indrelid
      join pg_class ic on ic.oid = i.indexrelid
      join pg_am am on am.oid = ic.relam
      where t.relname in ('memory_facts', 'knowledge_documents', 'knowledge_chunks');
    `);
    expect(indexes.rows.every((row) => row.amname === "btree")).toBe(true);
  });

  it("shows a signed-in user only their active tenant's memory", async () => {
    const rows = await asUser(MARIA_ID, TENANT_A_ID, () =>
      db.query<{ tenant_id: string; fact: string }>("select tenant_id, fact from public.memory_facts;"),
    );
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows.every((row) => row.tenant_id === TENANT_A_ID)).toBe(true);
  });

  it("returns nothing when the active tenant is missing or one the user does not belong to", async () => {
    const none = await asUser(MARIA_ID, null, () => db.query("select id from public.memory_facts;"));
    expect(none.rows).toHaveLength(0);
    const foreign = await asUser(MARIA_ID, TENANT_B_ID, () => db.query("select id from public.memory_facts;"));
    expect(foreign.rows).toHaveLength(0);
    const malformed = await asUser(MARIA_ID, "not-a-uuid", () => db.query("select id from public.memory_facts;"));
    expect(malformed.rows).toHaveLength(0);
  });

  it("searches only the caller's tenant even with a vector identical to another tenant's fact", async () => {
    const result = await asUser(MARIA_ID, TENANT_A_ID, () =>
      db.query<{ fact: string; subject: string }>(
        "select fact, subject from public.match_memory_facts($1, $2::extensions.vector);",
        ["how does Carlo pay", axisVector(1)],
      ),
    );
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.rows[0]?.subject).toBe("Carlo Mendoza");
    expect(result.rows.some((row) => row.fact.includes("TENANT B"))).toBe(false);
  });

  it("ignores a tenant id smuggled into the private ranking function", async () => {
    const result = await asUser(MARIA_ID, TENANT_A_ID, () =>
      db.query<{ fact: string }>(
        "select fact from private.rank_memory_facts($1, 'Carlo', $2::extensions.vector, null, 6, 0.5);",
        [TENANT_B_ID, axisVector(1)],
      ),
    );
    expect(result.rows).toEqual([]);
  });

  it("does not let signed-in users call the service-role search", async () => {
    await expect(
      asUser(MARIA_ID, TENANT_A_ID, () =>
        db.query("select * from public.match_memory_facts_service($1, 'Carlo');", [TENANT_B_ID]),
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it("lets server code search the tenant it resolved", async () => {
    const result = await asService(() =>
      db.query<{ fact: string }>("select fact from public.match_memory_facts_service($1, 'Carlo wire transfer');", [TENANT_B_ID]),
    );
    expect(result.rows.map((row) => row.fact)).toEqual(["TENANT B SECRET: Carlo pays by wire transfer"]);
  });

  it("finds the one page of a 100-page document that answers the question", async () => {
    const result = await asUser(MARIA_ID, TENANT_A_ID, () =>
      db.query<{ page_number: number }>("select page_number from public.match_knowledge_chunks('refund policy');"),
    );
    expect(result.rows.map((row) => row.page_number)).toEqual([42]);

    const other = await asUser(ELENA_ID, TENANT_B_ID, () =>
      db.query("select page_number from public.match_knowledge_chunks('refund policy');"),
    );
    expect(other.rows).toEqual([]);
  });

  it("returns nothing for an empty query and no vector", async () => {
    const result = await asUser(MARIA_ID, TENANT_A_ID, () => db.query("select id from public.match_memory_facts('   ');"));
    expect(result.rows).toEqual([]);
  });

  it("lets only members with memory:manage write, and only into their active tenant", async () => {
    await expect(
      asUser(AGENT_ID, TENANT_B_ID, () =>
        db.query(
          "insert into public.memory_facts (tenant_id, subject, fact, source) values ($1, 'Ana', 'Likes mornings', 'user_said');",
          [TENANT_B_ID],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);

    await expect(
      asUser(MARIA_ID, TENANT_A_ID, () =>
        db.query(
          "insert into public.memory_facts (tenant_id, subject, fact, source) values ($1, 'Ana', 'Planted fact', 'user_said');",
          [TENANT_B_ID],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);

    const inserted = await asUser(MARIA_ID, TENANT_A_ID, () =>
      db.query<{ id: string }>(
        "insert into public.memory_facts (tenant_id, subject, fact, source) values ($1, 'Ana', 'Likes mornings', 'user_said') returning id;",
        [TENANT_A_ID],
      ),
    );
    expect(inserted.rows).toHaveLength(1);
  });

  it("does not let a fact be superseded by a fact from another tenant", async () => {
    const a = await db.query<{ id: string }>("select id from public.memory_facts where tenant_id = $1 limit 1;", [TENANT_A_ID]);
    const b = await db.query<{ id: string }>("select id from public.memory_facts where tenant_id = $1 limit 1;", [TENANT_B_ID]);
    await expect(
      db.query("update public.memory_facts set superseded_by = $1 where id = $2;", [b.rows[0]!.id, a.rows[0]!.id]),
    ).rejects.toThrow(/foreign key/i);
  });

  it("forgets every revision of one fact and keeps another workspace's matching client", async () => {
    const insert = async (tenant: string, value: string, next: string | null = null) => {
      const { rows } = await db.query<{ id: string }>(
        "insert into public.memory_facts (tenant_id, subject, fact, source, superseded_by) values ($1, 'Jules', $2, 'user_said', $3) returning id",
        [tenant, value, next],
      );
      return rows[0]!.id;
    };
    const newest = await insert(TENANT_A_ID, "Friday");
    const middle = await insert(TENANT_A_ID, "Thursday", newest);
    await insert(TENANT_A_ID, "Wednesday", middle);
    await insert(TENANT_A_ID, "Prefers email");
    await insert(TENANT_B_ID, "Wednesday");
    await asUser(MARIA_ID, TENANT_A_ID, () => db.query("delete from public.memory_facts where id = $1", [newest]));
    const remaining = await db.query("select tenant_id, fact from public.memory_facts where subject = 'Jules' order by tenant_id");
    expect(remaining.rows).toEqual([
      { tenant_id: TENANT_A_ID, fact: "Prefers email" },
      { tenant_id: TENANT_B_ID, fact: "Wednesday" },
    ]);
  });
});
