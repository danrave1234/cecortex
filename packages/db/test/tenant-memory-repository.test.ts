import { MEMORY_EMBEDDING_DIMENSIONS, tenantContextFromMembership } from "@cecortex/domain";
import { describe, expect, it } from "vitest";
import {
  InMemoryTenantMemoryRepository,
  RepositoryError,
} from "../src/index.js";

const tenantA = tenantContextFromMembership({ tenantId: "tenant-a", userId: "maria", status: "active" });
const tenantB = tenantContextFromMembership({ tenantId: "tenant-b", userId: "elena", status: "active" });

function axisVector(axis: number): number[] {
  const values = new Array<number>(MEMORY_EMBEDDING_DIMENSIONS).fill(0);
  values[axis] = 1;
  return values;
}

describe("InMemoryTenantMemoryRepository", () => {
  it("does not revive an older budget after forgetting the current one", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    for (const amount of [4, 5, 6]) {
      await repo.rememberFact(tenantA, { subject: "Ana", category: "budget", fact: "Budget is " + amount + " million", source: "user_said" });
    }
    const current = await repo.listFacts(tenantA);
    expect(current).toHaveLength(1);
    expect(await repo.forgetFact(tenantA, current[0]!.id)).toBe(true);
    expect(await repo.listFacts(tenantA)).toEqual([]);
    expect(await repo.searchFacts(tenantA, { queryText: "budget" })).toEqual([]);
  });

  it("keeps each tenant's facts apart, even under the same subject and vector", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const a = await repo.rememberFact(tenantA, { subject: "Carlo", fact: "Pays cash", source: "user_said" });
    const b = await repo.rememberFact(tenantB, { subject: "Carlo", fact: "Pays by wire transfer", source: "user_said" });
    await repo.setFactEmbedding(tenantA, a.fact!.id, axisVector(1), "bge");
    await repo.setFactEmbedding(tenantB, b.fact!.id, axisVector(1), "bge");

    const hits = await repo.searchFacts(tenantA, { queryText: "how does Carlo pay", queryEmbedding: axisVector(1) });
    expect(hits.map((h) => h.fact)).toEqual(["Pays cash"]);
    expect((await repo.listFacts(tenantB)).map((f) => f.fact)).toEqual(["Pays by wire transfer"]);
  });

  it("cannot touch another tenant's fact by id", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const b = await repo.rememberFact(tenantB, { subject: "Carlo", fact: "Pays by wire transfer", source: "user_said" });
    expect(await repo.forgetFact(tenantA, b.fact!.id)).toBe(false);
    await expect(repo.setFactEmbedding(tenantA, b.fact!.id, axisVector(1), "bge")).rejects.toThrow(RepositoryError);
    expect(await repo.listFacts(tenantB)).toHaveLength(1);
  });

  it("stores censored text only", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const result = await repo.rememberFact(tenantA, { subject: "Ana", fact: "Her PIN is 4321, likes mornings", source: "user_said" });
    expect(result.fact?.fact).toBe("Her PIN is [security code], likes mornings");
    expect(result.redactedKinds).toEqual(["security_code"]);
  });

  it("rejects a fact that is empty once censored", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const result = await repo.rememberFact(tenantA, { subject: "Ana", fact: "  ", source: "user_said" });
    expect(result).toEqual({ outcome: "rejected", fact: null, redactedKinds: [] });
    expect(await repo.listFacts(tenantA)).toEqual([]);
  });

  it("settles: a repeat confirms, a changed value supersedes, history is kept", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const first = await repo.rememberFact(tenantA, { subject: "Ana", category: "budget", fact: "Budget is 5 million", source: "user_said" });
    const again = await repo.rememberFact(tenantA, { subject: "ana", category: "budget", fact: "budget is 5 million.", source: "assistant_inferred" });
    expect(again.outcome).toBe("confirmed");
    expect(again.fact?.id).toBe(first.fact?.id);
    expect(again.fact?.confirmations).toBe(2);

    const changed = await repo.rememberFact(tenantA, { subject: "Ana", category: "budget", fact: "Budget is 6 million", source: "user_said" });
    expect(changed.outcome).toBe("updated");
    expect((await repo.listFacts(tenantA)).map((f) => f.fact)).toEqual(["Budget is 6 million"]);

    // A thousand repeats add no rows: a settled workspace stops growing.
    for (let i = 0; i < 1000; i++) {
      await repo.rememberFact(tenantA, { subject: "Ana", category: "budget", fact: "Budget is 6 million", source: "user_said" });
    }
    const current = await repo.listFacts(tenantA);
    expect(current).toHaveLength(1);
    expect(current[0]?.confirmations).toBe(1001);
  });

  it("stops retrieving a timeline fact once it expires unless it is reconfirmed", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n));
    await repo.rememberFact(tenantA, { subject: "Ana", category: "timeline", fact: "Moving in on the fifteenth", source: "user_said" }, day(0));
    expect(await repo.searchFacts(tenantA, { queryText: "moving" }, day(29))).toHaveLength(1);
    expect(await repo.searchFacts(tenantA, { queryText: "moving" }, day(31))).toEqual([]);

    await repo.rememberFact(tenantA, { subject: "Bo", category: "timeline", fact: "Closing next week", source: "user_said" }, day(0));
    await repo.rememberFact(tenantA, { subject: "Bo", category: "timeline", fact: "Closing next week", source: "user_said" }, day(20));
    expect(await repo.searchFacts(tenantA, { queryText: "closing" }, day(45))).toHaveLength(1);
  });

  it("ranks by meaning when the words differ, and by words when there is no vector", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const parking = await repo.rememberFact(tenantA, { subject: "Hannah", fact: "Needs two parking slots", source: "user_said" });
    const cash = await repo.rememberFact(tenantA, { subject: "Carlo", fact: "Pays cash", source: "user_said" });
    await repo.setFactEmbedding(tenantA, parking.fact!.id, axisVector(5), "bge");
    await repo.setFactEmbedding(tenantA, cash.fact!.id, axisVector(9), "bge");

    const byMeaning = await repo.searchFacts(tenantA, { queryText: "where will she leave the car", queryEmbedding: axisVector(5) });
    expect(byMeaning.map((h) => h.subject)).toEqual(["Hannah"]);

    const byWords = await repo.searchFacts(tenantA, { queryText: "who pays cash" });
    expect(byWords.map((h) => h.subject)).toEqual(["Carlo"]);

    expect(await repo.searchFacts(tenantA, { queryText: "" })).toEqual([]);
  });

  it("refuses an embedding of the wrong size or with non-numbers", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const fact = await repo.rememberFact(tenantA, { subject: "Ana", fact: "Likes mornings", source: "user_said" });
    await expect(repo.setFactEmbedding(tenantA, fact.fact!.id, [1, 2, 3], "bge")).rejects.toThrow(/768/);
    const bad = axisVector(1);
    bad[3] = Number.NaN;
    await expect(repo.searchFacts(tenantA, { queryText: "x", queryEmbedding: bad })).rejects.toThrow(/768/);
  });

  it("fetches the one page of a 100-page document a question needs, for its own tenant only", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    const pages = Array.from({ length: 100 }, (_, i) =>
      i === 41 ? "Refund policy\n\nRefunds are issued within fourteen days of purchase." : `Page ${i + 1} covers routine store operations.`,
    );
    const added = await repo.addDocument(tenantA, { title: "Operations manual", pages });
    expect(added.deduplicated).toBe(false);
    expect(added.document.pageCount).toBe(100);

    const hits = await repo.searchChunks(tenantA, { queryText: "what is the refund policy" });
    expect(hits[0]?.pageNumber).toBe(42);
    expect(hits[0]?.documentTitle).toBe("Operations manual");
    expect(hits.reduce((sum, h) => sum + h.tokenEstimate, 0)).toBeLessThan(added.chunks.reduce((sum, c) => sum + c.tokenEstimate, 0) / 20);

    const page = await repo.getDocumentPage(tenantA, added.document.id, 42);
    expect(page.map((c) => c.content)).toEqual(["Refund policy Refunds are issued within fourteen days of purchase."]);
    expect(await repo.getDocumentPage(tenantB, added.document.id, 42)).toEqual([]);
    expect(await repo.searchChunks(tenantB, { queryText: "refund policy" })).toEqual([]);

    const again = await repo.addDocument(tenantA, { title: "Operations manual (copy)", pages });
    expect(again.deduplicated).toBe(true);
    expect(again.document.id).toBe(added.document.id);
  });

  it("refuses a document with no text or no title", async () => {
    const repo = new InMemoryTenantMemoryRepository();
    await expect(repo.addDocument(tenantA, { title: "Empty", pages: ["  ", ""] })).rejects.toThrow(/no text/);
    await expect(repo.addDocument(tenantA, { title: "  ", pages: ["Text"] })).rejects.toThrow(/title/);
  });
});
