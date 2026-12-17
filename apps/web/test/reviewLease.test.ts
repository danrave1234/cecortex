import { expect, it, vi } from "vitest";
import { changeTask, sweepTasks } from "../src/lib/reviewStore";
const fixture = vi.hoisted(() => ({
  row: {
    id: "test",
    tenant_id: "tenant",
    version: 2,
    attempts: 0,
    state: "active",
    next_at: "2026-10-10T00:00:00Z",
    payload: "",
  },
  update: vi.fn(),
}));
vi.mock("../src/lib/connections/secretBox", () => ({
  secretBoxReady: () => true,
  openSecret: (s: string) => s,
  sealSecret: (s: string) => s,
}));
vi.mock("../src/lib/supabase/server", () => ({
  createAdminClient: () => ({
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      lte() {
        return this;
      },
      or() {
        return this;
      },
      order() {
        return this;
      },
      limit() {
        return { data: [fixture.row] };
      },
      maybeSingle() {
        return { data: fixture.row };
      },
      update(value: unknown) {
        fixture.update(value);
        return this;
      },
      data: [fixture.row],
    }),
  }),
}));
const leads = vi.hoisted(() => vi.fn(async (_tenant: string) => []));
vi.mock("../src/lib/leadStore", () => ({ listLeads: leads }));
it("requires opt-in and refreshes only the scheduled workspace", async () => {
  const now = Date.parse("2026-12-13T10:00:00Z");
  const schedule = { title: "Brief", start: "2026-10-10T00:00", zone: "UTC", repeat: "daily" as const, briefing: true };
  fixture.row.payload = JSON.stringify({ tenant: "tenant", id: "test", key: "schedule", value: schedule });
  await sweepTasks(now);
  expect(leads).toHaveBeenCalledWith("tenant");
  expect(fixture.update.mock.calls.at(-1)?.[0].result).toContain("Lead briefing");
  fixture.update.mockClear();
  expect(await changeTask("tenant", { action: "create", schedule }, now)).toBe(false);
});
it("protects calendar pushes from cancellation and scheduler ticks until lease expiry", async () => {
  const now = Date.parse("2026-12-13T10:00:00Z");
  fixture.row.payload = JSON.stringify({
    tenant: "tenant",
    id: "test",
    key: "schedule",
    value: { title: "Payroll", start: "2026-10-10T00:00", zone: "UTC", repeat: "once", syncUntil: now + 30000 },
  });
  const cancel = () => changeTask("tenant", { id: "test", version: 2, action: "cancel" }, now);
  expect(await cancel()).toBe(false);
  expect(await sweepTasks(now)).toBe(0);
  expect(fixture.update).not.toHaveBeenCalled();
  expect(await sweepTasks(now + 31000)).toBe(1);
});
