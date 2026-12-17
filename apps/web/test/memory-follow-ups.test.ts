import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryTenantMemoryRepository } from "@cecortex/db";
import { tenantContextForSystem } from "@cecortex/domain";
import { memoriesForTurn } from "../src/lib/ceceClientMemory";
import { isClientFollowUp, memoryLookup, memoryQuery, memorySave } from "../src/lib/memoryRequests";

const workspace = "00000000-0000-4000-8000-000000000001";
let repo: InMemoryTenantMemoryRepository;
vi.mock("../src/lib/supabase/server", () => ({ createAdminClient: () => ({}) }));
vi.mock("@cecortex/db", async (original) => ({
  ...await original<typeof import("@cecortex/db")>(),
  SupabaseTenantMemoryRepository: class { constructor() { return repo; } },
}));

const user = (content: string) => ({ role: "user", content });
const assistant = (content: string) => ({ role: "assistant", content });
const history = [user("What do you remember about Ana Reyes?"), assistant("Luis prefers pickup.")];
const save = (subject: string, fact: string, category = "note", tenant = workspace) =>
  repo.rememberFact(tenantContextForSystem(tenant), { subject, fact, category, source: "user_said" });
async function lookup(message: string, turns = history) {
  return memoryLookup(message, await memoriesForTurn(workspace, message, turns), true, turns);
}

beforeEach(async () => {
  repo = new InMemoryTenantMemoryRepository();
  await save("Ana Reyes", "₱20,000", "budget");
  await save("Ana Reyes", "Prefers pickup.");
  await save("Luis", "Budget is ₱15,000.");
});

describe("client follow-ups", () => {
  it("uses the last explicit user subject across a short chain and follows an explicit switch", async () => {
    expect((await lookup("What’s her budget?"))?.spokenReply).toBe("₱20,000.");
    const turns = [...history, user("What’s her budget?"), assistant("₱20,000.")];
    expect((await lookup("And the timeline?", turns))?.spokenReply).toContain("don’t have that detail");
    expect((await lookup("What about Luis?", turns))?.spokenReply).toBe("Budget is ₱15,000.");
    expect((await lookup("What does she prefer?", [user("Remember that Ana Reyes prefers delivery.")]))?.spokenReply)
      .toBe("Prefers pickup.");
  });

  it("does not rely on the assistant, a topic change or multiple names", async () => {
    for (const turns of [
      [assistant("Ana Reyes")], [...history, user("Open settings")], [user("Tell me about Ana and Luis")],
      [...history, user("Her budget?"), user("Her timeline?"), user("Her preferences?")],
    ]) {
      expect((await lookup("What’s her budget?", turns))?.spokenReply).toContain("full name");
    }
  });

  it("asks for clarification before identifying by first name, even if only one has a budget", async () => {
    await save("Ana Cruz", "Prefers evenings.");
    const turns = [user("What do you remember about Ana?")];
    for (const question of ["What's her budget?", "Draft a reply to her."]) {
      expect((await lookup(question, turns))?.spokenReply).toContain("full name");
    }
    expect((await lookup("Ana Cruz", turns))?.spokenReply).toBe("Prefers evenings.");
  });

  it("asks for a name for changes and respects revoked access", async () => {
    for (const message of ["Remember that she likes email.", "Forget his budget."]) {
      expect(memorySave(message)).toBeNull();
      expect((await lookup(message))?.actions).toEqual([]);
      expect((await lookup(message))?.spokenReply).toContain("full name");
    }
    expect(memoryLookup("What’s her budget?", [], false, history)?.spokenReply).toContain("don’t have access");
  });

  it("resolves older data by client before answering or supplying context to the model", async () => {
    await save("Ana Reyes", "Foreign workspace.", "budget", "00000000-0000-4000-8000-000000000002");
    for (let i = 0; i < 110; i++) {
      await save("Ana Reyes", "Reference" + i);
      await save("Other " + i, "Budget is ₱50,000.");
    }
    expect((await lookup("Her budget?"))?.spokenReply).toBe("₱20,000.");
    const message = "Draft a reply for her.";
    expect(isClientFollowUp(message, history)).toBe(true);
    expect(memoryQuery(message, history)).toContain("Ana Reyes");
    const selected = await memoriesForTurn(workspace, message, history);
    expect(selected.length).toBeGreaterThan(0);
    expect(selected.every((m) => m.clientName === "Ana Reyes" && !m.fact.includes("Foreign"))).toBe(true);
    expect(memoryLookup(message, selected, true, history)).toBeNull();
  });
});
