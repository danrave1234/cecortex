import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migration = (name: string) =>
  readFileSync(path.resolve(__dirname, "../../../supabase/migrations", name), "utf8");

const HARNESS = `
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
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;
`;

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("profile usernames (real Postgres via PGlite)", () => {
  let db: PGlite;
  const setUsername = (id: string, username: string | null) =>
    db.query(`update public.profiles set username = $2 where id = $1 returning username;`, [id, username]);

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(HARNESS);
    await db.exec(migration("20261208000100_phase1_foundation.sql"));
    await db.exec(migration("20261208000200_phase2_events_and_ai_routing.sql"));
    await db.exec(migration("20261209000200_security_hardening.sql"));
    await db.exec(migration("20261209000300_profile_usernames.sql"));
    await db.exec(`insert into auth.users (id, email) values ('${A}', 'a@example.com'), ('${B}', 'b@example.com');`);
  });

  afterAll(async () => {
    await db.close();
  });

  it("accepts a well-formed username and keeps it unique", async () => {
    expect((await setUsername(A, "maria.santos")).rows).toEqual([{ username: "maria.santos" }]);
    await expect(setUsername(B, "maria.santos")).rejects.toThrow(/profiles_username_key/);
  });

  it("refuses usernames the sign-in form would not accept", async () => {
    for (const bad of ["Maria", "ma", "has space", "a@b", ".dot", "dot.", "two..dots", "x".repeat(31)]) {
      await expect(setUsername(B, bad), bad).rejects.toThrow(/profiles_username_format/);
    }
  });

  it("leaves the username optional", async () => {
    expect((await setUsername(B, null)).rows).toEqual([{ username: null }]);
  });
});
