import { beforeEach, it, expect, vi } from "vitest";
import { boardChange } from "../src/lib/boardStore";
const db = vi.hoisted(() => ({ lease: 0, version: 1, write: vi.fn(), get: vi.fn(), fail: false }));
vi.mock("../src/lib/reviewStore", () => ({
  table: () => ({
    select() {
      return this;
    },
    eq() {
      return this;
    },
    maybeSingle: () => ({
      data: { id: "one", tenant_id: "shop", version: db.version, state: "active", next_at: "2027-01-01T08:00:00Z" },
    }),
  }),
  read: () => ({ syncUntil: db.lease, title: "Invoice", zone: "UTC", start: "2027-01-01T08:00", repeat: "once" }),
  seal: () => "encrypted",
  commit: (old: { version: number }, next: { version: number }) => {
    if (db.fail || db.version !== old.version) return false;
    db.version = next.version;
    return true;
  },
}));
vi.mock("../src/lib/connections/secretBox", () => ({ sealSecret: (v: string) => v, openSecret: (v: string) => v }));
vi.mock("../src/lib/boardCalendar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/boardCalendar")>()),
  calendarGrant: () => ({ account: "qa" }),
  adapter: () => ({ write: db.write, get: db.get }),
}));
const change = (action: string, approval?: string) =>
  boardChange("shop", "owner", { id: "one", provider: "google", version: 1, action, approval });
const preview = async () => ((await change("preview")) as { approval: string }).approval;
const saved = { id: "event", title: "Invoice", due: "2027-01-01", zone: "UTC", etag: "a" };
beforeEach(() => {
  db.lease = 0;
  db.version = 1;
  db.fail = false;
  db.write.mockReset().mockResolvedValue(saved);
  db.get.mockReset().mockResolvedValue(null);
});
it("rejects changes during a push and permits recovery after lease expiry", async () => {
  db.lease = Date.now() + 30000;
  await expect(preview()).rejects.toThrow(/in progress/i);
  db.lease = Date.now() - 100;
  expect(await preview()).toBeTruthy();
});
it("does not retry an ambiguous provider timeout; a fresh comparison can recover the event", async () => {
  const proof = await preview();
  db.write.mockRejectedValueOnce(new Error("timeout"));
  await expect(change("push", proof)).rejects.toThrow(/unconfirmed/i);
  expect(db.version).toBe(3);
  db.get.mockResolvedValue(saved);
  const input = { id: "one", provider: "google" as const, version: db.version };
  const fresh = (await boardChange("shop", "owner", { ...input, action: "preview" })) as {
    approval: string;
    mode: string;
  };
  expect(fresh.mode).toBe("equal");
  await expect(
    boardChange("shop", "owner", { ...input, action: "confirm", approval: fresh.approval }),
  ).resolves.toEqual({ ok: true });
  expect(db.write).toHaveBeenCalledTimes(1);
});
it("claims an approval once across simultaneous requests", async () => {
  const proof = await preview();
  const results = await Promise.allSettled([change("push", proof), change("push", proof)]);
  expect(db.write).toHaveBeenCalledTimes(1);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("does not contact the provider for a write after a local edit during comparison", async () => {
  const proof = await preview();
  db.get.mockImplementationOnce(() => {
    db.version++;
    return null;
  });
  await expect(change("push", proof)).rejects.toThrow();
  expect(db.write).not.toHaveBeenCalled();
});
it("distinguishes an event written but not linked from a failed write", async () => {
  const proof = await preview();
  db.write.mockImplementationOnce(() => {
    db.fail = true;
    return saved;
  });
  await expect(change("push", proof)).rejects.toThrow(/calendar was updated/i);
});
