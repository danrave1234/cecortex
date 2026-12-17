import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryTenantMemoryRepository } from "@cecortex/db";
import { tenantContextForSystem } from "@cecortex/domain";
import { DELETE, GET, POST } from "../src/app/api/cece/memory/route";
import { findMemberWorkspace } from "../src/lib/userWorkspaces";
import { forgetClientFact, memoriesForTurn } from "../src/lib/ceceClientMemory";
import { memoryLookup } from "../src/lib/memoryRequests";

const userId = "00000000-0000-4000-8000-000000000001";
const tenantId = "00000000-0000-4000-8000-000000000002";
const otherId = "00000000-0000-4000-8000-000000000003";
const slug = "sample-shop";
const endpoint = "https://app.example.test/api/cece/memory";
const openedStore = vi.fn();
let signedIn: boolean;
let repository: InMemoryTenantMemoryRepository;
let member: ReturnType<typeof membership>;

function membership(role: string, granted: string[] = [], revoked: string[] = []) {
  return {
    role, granted_permissions: granted, revoked_permissions: revoked,
    tenants: {
      id: tenantId, slug, name: "Sample shop", status: "active",
      tenant_assistant_settings: [{ assistant_name: "Cece" }],
    },
  };
}

// Keep the actual access checks and memory adapter in the request path.
vi.mock("../src/lib/session", () => ({ getSessionUser: async () => signedIn ? { userId } : null }));
vi.mock("../src/lib/supabase/config", () => ({ getSupabasePublicConfig: () => ({}) }));
vi.mock("../src/lib/supabase/server", () => ({
  createAdminClient: () => ({
    from(table: string) {
      expect(table).toBe("tenant_memberships");
      const filters: Record<string, string> = {};
      const query = {
        select(columns: string) {
          expect(columns).toContain("granted_permissions");
          expect(columns).toContain("revoked_permissions");
          return query;
        },
        eq(column: string, value: string) {
          filters[column] = value;
          return query;
        },
        get data() {
          return filters.user_id === userId && filters.status === "active" ? [member] : [];
        },
      };
      return query;
    },
  }),
}));
vi.mock("@cecortex/db", async (importOriginal) => ({
  ...await importOriginal<typeof import("@cecortex/db")>(),
  SupabaseTenantMemoryRepository: class {
    constructor() {
      openedStore();
      return repository;
    }
  },
}));

beforeEach(() => {
  signedIn = true;
  member = membership("viewer");
  repository = new InMemoryTenantMemoryRepository();
  openedStore.mockClear();
});

const get = (workspace = slug) => GET(new Request(endpoint + "?tenantId=" + workspace));
const post = (body: object) => POST(new Request(endpoint, {
  method: "POST", body: JSON.stringify({ tenantId: slug, ...body }),
}));
const remove = (id: string) => DELETE(new Request(endpoint + "?tenantId=" + slug + "&id=" + id, { method: "DELETE" }));

describe("client recall outside the recent window", () => {
  const ctx = tenantContextForSystem(tenantId);
  const remember = (subject: string, fact: string, date = "2026-01-01") =>
    repository.rememberFact(ctx, { subject, fact, source: "user_said" }, new Date(date));
  const recall = async (name: string) => {
    const question = "What do you remember about " + name + "?";
    return memoryLookup(question, await memoriesForTurn(tenantId, question))?.spokenReply;
  };

  beforeEach(async () => {
    await remember("Ana Reyes", "Calls after lunch.");
    await remember("General", "Our warranty period is two years.");
    for (let i = 0; i < 126; i++) {
      await remember("Shop " + i, "Prefers email.", "2026-02-01");
    }
    await repository.rememberFact(tenantContextForSystem(otherId), {
      subject: "Ana Reyes", fact: "Other business only.", source: "user_said",
    });
  });

  it("recalls an old name or topic without including another workspace", async () => {
    expect(await recall("ana")).toBe("Calls after lunch.");
    expect(await recall("ANA REYES")).toBe("Calls after lunch.");
    expect(await recall("our warranty period")).toContain("two years");
    const result = await memoriesForTurn(tenantId, "When should I call Ana?");
    expect(result.some((m) => m.clientName === "Ana Reyes")).toBe(true);
    expect(result.every((m) => m.tenantId === tenantId && !m.fact.includes("Other business"))).toBe(true);
    expect(new Set(result.map((m) => m.id)).size).toBe(result.length);
  });

  it("checks old matches before speaking or deleting a newer client's details", async () => {
    await remember("Ana Torres", "Prefers texts.", "2026-03-01");
    expect(await recall("Ana")).toContain("full name");
    expect(await forgetClientFact({ tenantId, clientName: "Ana" })).toBe(0);
    expect(await forgetClientFact({ tenantId, query: "Prefers email" })).toBe(0);
    expect(await forgetClientFact({ tenantId, clientName: "Ana Reyes", query: "lunch" })).toBe(1);
    expect(await recall("Ana")).toBe("Prefers texts.");
    expect(await repository.listFacts(tenantContextForSystem(otherId))).toHaveLength(1);
  });
});

describe("workspace memory permissions", () => {
  it("uses each role's default and applies overrides with revocations taking precedence", async () => {
    for (const role of ["owner", "admin", "manager", "agent", "viewer"]) {
      member = membership(role);
      const expected = role === "viewer" || role === "agent" ? "read" : "manage";
      expect((await findMemberWorkspace(userId, slug))?.memoryAccess).toBe(expected);
    }
    member = membership("viewer", ["memory:manage"]);
    expect((await findMemberWorkspace(userId, tenantId))?.memoryAccess).toBe("manage");
    member = membership("admin", ["memory:manage"], ["memory:manage"]);
    expect((await findMemberWorkspace(userId, slug))?.memoryAccess).toBe("read");
    member = membership("owner", ["memory:read"], ["memory:read"]);
    expect((await findMemberWorkspace(userId, slug))?.memoryAccess).toBe("none");
  });

  it("rejects unknown roles, inactive workspaces and non-members", async () => {
    expect(await findMemberWorkspace("different-user", slug)).toBeNull();
    member = membership("invalid", ["memory:manage"]);
    expect(await findMemberWorkspace(userId, slug)).toBeNull();
    member = membership("owner");
    member.tenants.status = "suspended";
    expect(await findMemberWorkspace(userId, tenantId)).toBeNull();
  });
});

describe("/api/cece/memory", () => {
  it("rejects signed-out and cross-workspace requests before opening the store", async () => {
    signedIn = false;
    expect((await get()).status).toBe(401);
    signedIn = true;
    member = membership("owner");
    expect((await get(otherId)).status).toBe(403);
    expect((await post({ tenantId: otherId, fact: "Closed Mondays." })).status).toBe(403);
    expect(openedStore).not.toHaveBeenCalled();
  });

  it("denies every operation when read is revoked, even if manage is granted", async () => {
    member = membership("agent", ["memory:manage"], ["memory:read"]);
    expect((await get()).status).toBe(403);
    expect((await post({ action: "search", subject: "Ana" })).status).toBe(403);
    expect((await post({ fact: "Pickup only.", memoryAccess: "manage" })).status).toBe(403);
    expect((await remove(otherId)).status).toBe(403);
    expect(openedStore).not.toHaveBeenCalled();
  });

  it("lets a reader page and search beyond the 100 newest rows, but never write", async () => {
    const ctx = tenantContextForSystem(tenantId);
    for (let i = 0; i <= 100; i++) {
      await repository.rememberFact(ctx, {
        subject: "Ana " + i, fact: "Pickup only.", source: "user_said",
      }, new Date(Date.UTC(2026, 0, 1, 0, i)));
    }
    await repository.rememberFact(ctx, { subject: "Sam", fact: "Delivery only.", source: "user_said" });
    const first = await get();
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBe("private, no-store");
    const page = await first.json();
    expect(page).toMatchObject({ canManage: false, nextOffset: 25 });
    expect(page.facts).toHaveLength(25);

    const search = await post({ action: "search", subject: " ANA ", offset: 100 });
    expect(search.status).toBe(200);
    expect(search.headers.get("Cache-Control")).toBe("private, no-store");
    const last = await search.json();
    expect(last).toMatchObject({
      canManage: false, nextOffset: null, facts: [{ clientName: "Ana 0", tenantId }],
    });
    expect((await post({ fact: "Changed.", role: "owner" })).status).toBe(403);
    expect((await remove(last.facts[0].id)).status).toBe(403);
    expect(await repository.listFacts(ctx, { subject: "Ana 0" })).toHaveLength(1);
  });

  it("rejects invalid offsets and unknown operations without opening memory", async () => {
    member = membership("manager");
    for (const offset of [-1, 1.5, "25", 2_147_483_648, Number.MAX_SAFE_INTEGER + 1]) {
      expect((await post({ action: "search", offset })).status).toBe(400);
    }
    expect((await post({ action: "other", fact: "Do not save." })).status).toBe(400);
    expect((await post({ fact: " " })).status).toBe(400);
    expect((await remove("")).status).toBe(400);
    expect(openedStore).not.toHaveBeenCalled();
  });

  it("applies a manage grant to writes and deletes, scoped to the resolved workspace", async () => {
    member = membership("viewer", ["memory:manage"]);
    const detail = { clientName: "Ana", category: "preference", fact: "Prefers mornings." };
    const saved = await post(detail);
    expect(saved.status).toBe(200);
    const { fact } = await saved.json();
    expect(fact).toMatchObject({ ...detail, tenantId, source: "user_said" });
    expect(await (await get()).json()).toEqual({ facts: [fact], canManage: true, nextOffset: null });

    const other = tenantContextForSystem(otherId);
    const foreign = await repository.rememberFact(other, {
      subject: "Ana", fact: "Prefers afternoons.", source: "user_said",
    });
    expect(await (await remove(foreign.fact!.id)).json()).toEqual({ removed: 0 });
    expect(await repository.listFacts(other)).toHaveLength(1);
    const deleted = await DELETE(new Request(endpoint, {
      method: "DELETE", body: JSON.stringify({ tenantId: slug, id: fact.id }),
    }));
    expect(await deleted.json()).toEqual({ removed: 1 });
    expect(await (await get()).json()).toEqual({ facts: [], canManage: true, nextOffset: null });
  });
});
