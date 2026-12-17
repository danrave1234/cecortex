import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseFoundationRepository } from "../src/index.js";

/**
 * A stand-in for the Supabase client that records each `select` and answers with fixed rows.
 * It checks how queries are written, which the in-memory repository used by the API tests cannot.
 */
function recordingClient(rows: unknown[]) {
  const selects: string[] = [];
  const builder = {
    select(columns: string) {
      selects.push(columns);
      return builder;
    },
    eq() {
      return builder;
    },
    then(resolve: (value: { data: unknown[]; error: null }) => void) {
      resolve({ data: rows, error: null });
    },
  };
  const client = { from: () => builder } as unknown as SupabaseClient;
  return { client, selects };
}

describe("SupabaseFoundationRepository queries", () => {
  it("syncs Auth email without overwriting a saved name or username when Google signs in", async () => {
    const current = { id: "u1", email: "a@example.test", full_name: "Saved Name", username: "saved" };
    const builder = {
      upsert(values: object) { Object.assign(current, values); return builder; },
      select: () => builder,
      single: () => ({ data: current, error: null }),
    };
    const client = { from: () => builder } as unknown as SupabaseClient;
    const profile = await new SupabaseFoundationRepository(client).ensureProfile({
      id: current.id, email: "new@example.test", fullName: "Google Name",
    });
    expect(profile).toMatchObject({ email: "new@example.test", fullName: "Saved Name" });
    expect(current.username).toBe("saved");
  });

  it("only seeds a blank profile name if it is still blank at write time", async () => {
    const filters: Record<string, string> = {};
    let patch: unknown;
    const builder = {
      upsert: () => builder,
      select: () => builder,
      single: () => ({ data: { id: "u1", full_name: "" }, error: null }),
      update(values: object) { patch = values; return builder; },
      eq(key: string, value: string) { filters[key] = value; return builder; },
      maybeSingle: () => ({ data: null, error: null }),
    };
    const client = { from: () => builder } as unknown as SupabaseClient;
    await new SupabaseFoundationRepository(client).ensureProfile({
      id: "u1", email: "a@example.test", fullName: "Google Name",
    });
    expect(patch).toEqual({ full_name: "Google Name" });
    expect(filters).toEqual({ id: "u1", full_name: "" });
  });

  it("sweeps overdue retries and interrupted work without picking up active leases", async () => {
    let filter = "";
    const builder = {
      select: () => builder,
      or(value: string) { filter = value; return builder; },
      order: () => builder,
      limit: () => ({ data: [], error: null }),
    };
    const client = { from: () => builder } as unknown as SupabaseClient;
    await new SupabaseFoundationRepository(client).listRetryDueEvents("2026-12-12T01:00:00.000Z");
    expect(filter).toEqual([
      "and(status.eq.failed,next_retry_at.lte.2026-12-12T01:00:00.000Z)",
      "and(status.eq.pending,updated_at.lte.2026-12-12T00:58:00.000Z)",
      "and(status.in.(queued,processing),updated_at.lte.2026-12-12T00:30:00.000Z)",
    ].join(","));
  });

  it("claims using the persisted attempt and the exact row version, tolerating a lost race", async () => {
    const row = {
      id: "e1", tenant_id: "t1", status: "queued", attempt_count: 3, max_attempts: 5,
      updated_at: "2026-12-12T00:00:00.123456+00:00",
    };
    let patch: unknown;
    const filters: Record<string, unknown> = {};
    const builder = {
      select: () => builder,
      update(value: unknown) { patch = value; return builder; },
      eq(column: string, value: unknown) {
        if (patch) filters[column] = value;
        return builder;
      },
      maybeSingle: () => ({ data: patch ? null : row, error: null }),
    };
    const client = { from: () => builder } as unknown as SupabaseClient;
    const claim = await new SupabaseFoundationRepository(client).claimCloudEventForProcessing("t1", "e1");
    expect(claim).toBeNull();
    expect(patch).toEqual({ status: "processing", attempt_count: 4, next_retry_at: null });
    expect(filters).toEqual({
      tenant_id: "t1", id: "e1", status: "queued", attempt_count: 3, updated_at: row.updated_at,
    });
  });

  it("joins a member's own profile, not the profile of whoever invited them", async () => {
    const { client, selects } = recordingClient([
      {
        id: "m1",
        tenant_id: "t1",
        user_id: "u1",
        role: "owner",
        status: "active",
        granted_permissions: [],
        revoked_permissions: [],
        invited_by: "u2",
        joined_at: null,
        created_at: "2026-12-09T00:00:00.000Z",
        updated_at: "2026-12-09T00:00:00.000Z",
        profiles: { id: "u1", email: "owner@example.com", full_name: "Owner", avatar_url: null },
      },
    ]);

    const members = await new SupabaseFoundationRepository(client).listTenantMembers("t1");

    // tenant_memberships has two foreign keys to profiles; an unqualified embed is rejected as ambiguous.
    expect(selects[0]).toContain("profiles!user_id(");
    expect(members[0]?.profile).toEqual({ id: "u1", email: "owner@example.com", fullName: "Owner", avatarUrl: null });
  });
});
