import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { it, expect } from "vitest";

it("keeps review tasks server-only and atomically advances each tenant revision once", async () => {
  const db = new PGlite();
  const tenant = crypto.randomUUID(),
    other = crypto.randomUUID(),
    id = crypto.randomUUID();
  try {
    await db.exec(`
      create role authenticated nologin;
      create role anon nologin;
      create role service_role nologin bypassrls;
      create table public.tenants(id uuid primary key);
      insert into public.tenants values ('${tenant}'), ('${other}');
    `);
    await db.exec(
      readFileSync(
        new URL("../../../supabase/migrations/20261214000100_owner_review_tasks.sql", import.meta.url),
        "utf8",
      ),
    );
    await db.exec("set role service_role");
    await db.query(
      "insert into owner_review_tasks(id,tenant_id,state,next_at,payload) values ($1,$2,'active',now(),'sealed')",
      [id, tenant],
    );
    const finish = (scope: string) =>
      db.query(
        "update owner_review_tasks set version=2,state='done',result='encrypted',next_at=null where id=$1 and tenant_id=$2 and version=1 returning id",
        [id, scope],
      );
    expect((await finish(other)).rows).toHaveLength(0);
    expect((await finish(tenant)).rows).toHaveLength(1);
    expect((await finish(tenant)).rows).toHaveLength(0);
    for (const role of ["authenticated", "anon"]) {
      await db.exec("reset role; set role " + role);
      await expect(db.query("select payload from owner_review_tasks")).rejects.toThrow(/permission denied/i);
      await expect(db.query("update owner_review_tasks set state='cancelled'")).rejects.toThrow(/permission denied/i);
    }
    await db.exec("reset role");
    await db.query("delete from tenants where id=$1", [tenant]);
    expect((await db.query("select * from owner_review_tasks")).rows).toHaveLength(0);
  } finally {
    await db.close();
  }
}, 30000);
