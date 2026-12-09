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
