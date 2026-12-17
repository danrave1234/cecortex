import { tenantContextForSystem } from "@cecortex/domain";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SupabaseTenantMemoryRepository } from "../src/supabase-tenant-memory-repository.js";

const ctx = tenantContextForSystem("tenant-a");
const db = new PGlite();

beforeAll(async () => {
  // The pre-migration foreign key reactivates any omitted predecessor.
  await db.exec(`
    create table memory_facts (
      tenant_id text not null, id text not null, superseded_by text,
      primary key (tenant_id, id),
      foreign key (tenant_id, superseded_by) references memory_facts (tenant_id, id)
        on delete set null (superseded_by)
    );
  `);
}, 30_000);
afterAll(async () => { await db.close(); });

beforeEach(async () => {
  await db.exec(`
    truncate memory_facts;
    insert into memory_facts values
      ('tenant-a', 'latest', null), ('tenant-a', 'left', 'latest'), ('tenant-a', 'right', 'latest'),
      ('tenant-a', 'first', 'left'), ('tenant-a', 'other', null),
      ('tenant-b', 'latest', null), ('tenant-b', 'first', 'latest'), ('tenant-b', 'private', null);
  `);
});

/** Run the real Supabase query builder against a local SQL adapter, with no network requests. */
function setup(options: { truncate?: boolean; changeOnRead?: number; denyRead?: boolean } = {}) {
  const reads: string[] = [];
  const deletes: string[] = [];
  const client = createClient("https://example.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const params = url.searchParams;
        expect(url.pathname).toBe("/rest/v1/memory_facts");
        expect(params.get("tenant_id")).toBe("eq.tenant-a");
        expect(params.get("select")).toBe("id");
        const deleting = init?.method === "DELETE";
        const filter = params.get(deleting ? "id" : "superseded_by")!;
        const ids = filter.startsWith("eq.") ? [filter.slice(3)] : filter.slice(4, -1).split(",");
        if (deleting) {
          deletes.push(filter);
        } else {
          reads.push(filter);
          expect(new Headers(init?.headers).get("prefer")).toContain("count=exact");
          expect(Number(params.get("limit"))).toBeGreaterThan(0);
          if (options.denyRead) {
            return Response.json({ code: "42501", message: "Denied" }, { status: 403 });
          }
          if (reads.length === options.changeOnRead) {
            await db.exec("insert into memory_facts values ('tenant-a', 'late', 'latest')");
          }
        }
        const result = await db.query(
          deleting
            ? "delete from memory_facts where tenant_id = $1 and id = any($2::text[]) returning id"
            : "select id from memory_facts where tenant_id = $1 and superseded_by = any($2::text[])",
          [params.get("tenant_id")!.slice(3), ids],
        );
        const rows = deleting ? result.rows : result.rows.slice(0, options.truncate ? 1 : Number(params.get("limit")));
        return Response.json(rows, { headers: { "content-range": "*/" + result.rows.length } });
      },
    },
  });
  return { repo: new SupabaseTenantMemoryRepository(client, "service"), reads, deletes };
}

describe("forgetting client facts before the cascading delete migration", () => {
  it("removes a branching history in one scoped delete and leaves unrelated facts alone", async () => {
    const { repo, deletes } = setup();
    expect(await repo.forgetFact(ctx, "latest")).toBe(true);
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatch(/^in\./);
    const remaining = await db.query("select tenant_id, id, superseded_by from memory_facts order by tenant_id, id");
    expect(remaining.rows).toEqual([
      { tenant_id: "tenant-a", id: "other", superseded_by: null },
      { tenant_id: "tenant-b", id: "first", superseded_by: "latest" },
      { tenant_id: "tenant-b", id: "latest", superseded_by: null },
      { tenant_id: "tenant-b", id: "private", superseded_by: null },
    ]);
  });

  it("keeps single-id deletes and returns false for missing or foreign ids", async () => {
    const { repo, deletes } = setup();
    expect(await repo.forgetFact(ctx, "other")).toBe(true);
    expect(await repo.forgetFact(ctx, "other")).toBe(false);
    expect(await repo.forgetFact(ctx, "private")).toBe(false);
    expect(deletes).toEqual(["eq.other", "eq.other", "eq.private"]);
  });

  it.each([
    [{ truncate: true }, "INVALID_STATE"],
    [{ denyRead: true }, "FORBIDDEN"],
    [{ changeOnRead: 2 }, "CONFLICT"],
  ] as const)("refuses to delete when a lookup fails or the revision set changes (%o)", async (options, code) => {
    const { repo, deletes } = setup(options);
    await expect(repo.forgetFact(ctx, "latest")).rejects.toMatchObject({ code });
    expect(deletes).toEqual([]);
  });

  it("rejects oversized histories and cycles before deleting anything", async () => {
    const { repo, deletes } = setup();
    await db.exec(`
      insert into memory_facts select 'tenant-a', i::text, 'other' from generate_series(1, 64) i;
      update memory_facts set superseded_by = 'first' where tenant_id = 'tenant-a' and id = 'latest';
    `);
    for (const id of ["other", "latest"]) {
      await expect(repo.forgetFact(ctx, id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    }
    expect(deletes).toEqual([]);
  });
});
