import { describe, expect, it } from "vitest";
import {
  chunkDocumentPages,
  factExpiry,
  GENERAL_SUBJECT,
  MEMORY_LIMITS,
  prepareFactForStorage,
  TenantContextError,
  tenantContextForSystem,
  tenantContextFromMembership,
} from "../src/index.js";

describe("tenant context", () => {
  it("is made from an active membership", () => {
    const ctx = tenantContextFromMembership({ tenantId: "t1", userId: "u1", status: "active" });
    expect(ctx.tenantId).toBe("t1");
    expect(ctx.actorUserId).toBe("u1");
  });

  it("refuses invited or suspended members and empty ids", () => {
    expect(() => tenantContextFromMembership({ tenantId: "t1", userId: "u1", status: "invited" })).toThrow(TenantContextError);
    expect(() => tenantContextFromMembership({ tenantId: "t1", userId: "u1", status: "suspended" })).toThrow(TenantContextError);
    expect(() => tenantContextFromMembership({ tenantId: " ", userId: "u1", status: "active" })).toThrow(TenantContextError);
  });

  it("acts for a system task with no user only when given a resolved tenant", () => {
    expect(tenantContextForSystem("t1").actorUserId).toBeNull();
    expect(() => tenantContextForSystem("")).toThrow(TenantContextError);
  });
});

describe("prepareFactForStorage", () => {
  it("censors private details in the fact and the subject before anything else", () => {
    const prepared = prepareFactForStorage({
      subject: "Ana   Cruz",
      category: "Note",
      fact: "Her card is 4111 1111 1111 1111 and   she prefers mornings",
    });
    expect(prepared).toEqual({
      subject: "Ana Cruz",
      category: "note",
      fact: "Her card is [card number] and she prefers mornings",
      redactedKinds: ["card_number"],
    });
  });

  it("returns null when nothing but whitespace or a censored value is left", () => {
    expect(prepareFactForStorage({ fact: "   " })).toBeNull();
    expect(prepareFactForStorage({ fact: "password: hunter2" })?.fact).toBe("password: [password]");
    expect(prepareFactForStorage({ fact: "4111 1111 1111 1111" })).toBeNull();
  });

  it("defaults the subject and category and cuts long text to the column limit", () => {
    const prepared = prepareFactForStorage({ subject: null, category: "!!", fact: "x".repeat(5000) });
    expect(prepared?.subject).toBe(GENERAL_SUBJECT);
    expect(prepared?.category).toBe("note");
    expect(prepared?.fact.length).toBe(MEMORY_LIMITS.factChars);
  });
});

describe("factExpiry", () => {
  it("expires timeline facts thirty days after the last confirmation and nothing else", () => {
    const confirmed = new Date("2026-12-01T00:00:00.000Z");
    expect(factExpiry("timeline", confirmed)?.toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(factExpiry("preference", confirmed)).toBeNull();
  });
});

describe("chunkDocumentPages", () => {
  const hundredPages = Array.from({ length: 100 }, (_, i) =>
    i === 41
      ? "Refunds\n\nRefunds are issued within fourteen days of purchase with a receipt."
      : `Section ${i + 1}\n\n${"Routine store operations and opening procedures. ".repeat(40)}`,
  );

  it("never lets a chunk cross a page, and every page is covered", () => {
    const chunks = chunkDocumentPages(hundredPages);
    const pages = new Set(chunks.map((c) => c.pageNumber));
    expect(pages.size).toBe(100);
    expect(chunks.filter((c) => c.pageNumber === 42).map((c) => c.content)).toEqual([
      "Refunds Refunds are issued within fourteen days of purchase with a receipt.",
    ]);
    expect(chunks.map((c) => c.chunkIndex)).toEqual(chunks.map((_, i) => i));
  });

  it("keeps each chunk within the token target and carries the heading", () => {
    const chunks = chunkDocumentPages(hundredPages, { targetTokens: 100 });
    expect(chunks.every((c) => c.content.length <= 400)).toBe(true);
    expect(chunks.find((c) => c.pageNumber === 2)?.heading).toBe("Section 2");
  });

  it("loses no words: without overlap the chunks rejoin into the page text", () => {
    const page = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
    const chunks = chunkDocumentPages([page], { targetTokens: 60, overlapWords: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((c) => c.content).join(" ")).toBe(page);
  });

  it("repeats the overlap at the start of the next chunk on the same page", () => {
    const page = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
    const [first, second] = chunkDocumentPages([page], { targetTokens: 60, overlapWords: 5 });
    const tail = first?.content.split(" ").slice(-5).join(" ");
    expect(second?.content.startsWith(tail ?? "missing")).toBe(true);
  });

  it("censors private details before chunking and skips empty pages", () => {
    const chunks = chunkDocumentPages(["Wire to account number 1234567890 today.", "   ", ""]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.content).toBe("Wire to account number [account number] today.");
  });

  it("returns nothing for no pages and refuses a document over the page limit", () => {
    expect(chunkDocumentPages([])).toEqual([]);
    expect(() => chunkDocumentPages(new Array<string>(MEMORY_LIMITS.maxPages + 1).fill("x"))).toThrow(RangeError);
  });
});
