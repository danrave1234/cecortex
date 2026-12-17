import { it, expect, vi } from "vitest";
import { boardItems, boardChange } from "../src/lib/boardStore";
it("moving a recurring review keeps its date dynamic until explicitly edited", async () => {
  const job = {
    id: "day",
    version: 1,
    state: "active",
    next_at: "2026-12-14T08:00:00Z",
    schedule: { title: "Opening", start: "2026-12-14T08:00", repeat: "daily", zone: "UTC" },
  };
  rows.splice(0, rows.length, job);
  const get = async () => (await boardItems("shop", "owner"))[0];
  const move = async (due: string) => {
    const card = await get();
    await boardChange("shop", "owner", {
      action: "edit",
      id: card.id,
      version: card.version,
      title: card.title,
      card: { ...card, status: "Doing", due },
    });
  };
  await move("2026-12-14");
  rows[0].next_at = "2026-12-15T08:00:00Z";
  expect(await get()).toMatchObject({ due: "2026-12-15", status: "Doing" });
  await move("2026-12-19");
  rows[0].next_at = "2026-12-16T08:00:00Z";
  expect(await get()).toMatchObject({ due: "2026-12-19", status: "Doing" });
  rows.length = 0;
});
const rows = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("../src/lib/reviewStore", () => ({
  read: (row: any) => row.schedule,
  seal: (_: unknown, _key: string, s: object) => JSON.stringify(s),
  commit: (_old: unknown, row: { payload: string }) => {
    rows[0] = { ...row, schedule: JSON.parse(row.payload) };
    return true;
  },
  table: () => ({
    select() {
      return this;
    },
    maybeSingle: () => ({ data: rows[0] }),
    eq() {
      return this;
    },
    neq() {
      return this;
    },
    limit: () => ({ data: rows }),
  }),
}));
vi.mock("../src/lib/boardCalendar", () => ({}));
vi.mock("../src/lib/connections/secretBox", () => ({}));
it("projects the next local review date and respects explicit deadlines and completion", async () => {
  const schedule = { title: "Stock check", zone: "Asia/Manila", start: "2026-12-13T02:00", repeat: "weekly" };
  const job = { version: 2, state: "active", next_at: "2026-12-19T18:00:00Z", schedule };
  const card = { board: "Shop", owner: "Ana", priority: "High", status: "Doing", zone: "UTC", due: "2026-12-16" };
  rows.length = 0;
  rows.push(
    { ...job, id: "1" },
    { ...job, id: "2", state: "done", next_at: null, schedule: { ...schedule, repeat: "once" } },
    { ...job, id: "3", schedule: { ...schedule, card } },
    { ...job, id: "4", state: "paused" },
  );
  const result = await boardItems("shop", "owner");
  expect(result.map((r) => [r.due, r.status])).toEqual([
    ["2026-12-20", "To do"],
    ["2026-12-13", "Done"],
    ["2026-12-16", "Doing"],
    ["", "To do"],
  ]);
});
