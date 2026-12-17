import { it, expect } from "vitest";
import { csv, columns, analyse, snapshot } from "../src/lib/reports";
import { parseLead } from "../src/lib/leadDesk";
import { nextRun, tick, validate, transition, type Job } from "../src/lib/reviewTasks";
import { businessCommand } from "../src/lib/businessCommands";

const table = csv(
  'Invoice,Customer,Due date,Amount,Paid,Currency,Status,Sale date,Cost\n1,"Acme, Inc",2026-12-01,120,20,PHP,Partial,2026-10-01,50\n1,Acme,2026-12-01,120,20,PHP,Partial,2026-10-01,50\n2,B,2026-12-01,100,0,USD,Cancelled\n3,C,2026-12-01,200,0,USD,Paid,2026-11-02,80\n4,D,2026-12-11,50.30,10.10,USD,Open\n5,E,2026-12-20,100,0,PHP,Unpaid\nTotal,,,999,0,USD,Open',
);
const run = () => analyse(table, columns(table.rows[0]!), "2026-12-13", "PHP", "MDY");
it("separates money, projects minimal snapshots and excludes paid, cancelled, totals and repeats", () => {
  const r = run();
  expect(r.actions.map((a) => [a.name, a.cents, a.ref])).toEqual([
    ["Acme, Inc", 10000, 2],
    ["D", 4020, 6],
  ]);
  expect(r.summary).toContain("PHP 100.00");
  expect(r.summary).toContain("USD 40.20");
  expect(r.sales.join(" ")).toContain("2026-10");
  expect(r.sales.join(" ")).toContain("58.33%");
  expect(snapshot(r)).toHaveLength(3);
  expect(JSON.stringify(snapshot(r))).not.toContain("Acme");
});
it("rejects impossible dates and unclear payments and suppresses unsupported analytics", () => {
  const t = csv(
    "Booking ID,Guest,Due,Total,Status\na,Bo,31/02/2026,50,unpaid\nb,Mo,12/12/2026,30,partial\nc,Jo,12/12/2026,70,unpaid",
  );
  const r = analyse(t, columns(t.rows[0]!), "2026-12-13", "EUR", "DMY");
  expect(r.actions.map((x) => x.name)).toEqual(["Jo"]);
  expect(r.sales).toEqual([]);
  expect(r.warnings.length).toBe(2);
});
it("keeps slash commands local", () => {
  expect(businessCommand("/tasks")).toBe("tasks");
  expect(businessCommand("/reports")).toBe("reports");
});
const spec = { title: "Monday", start: "2026-12-14T08:00", zone: "Asia/Manila", repeat: "weekly" as const };
it("computes local wall time, month-end anchors and daylight saving", () => {
  expect(nextRun(spec, Date.parse("2026-12-13"))).toBe("2026-12-14T00:00:00.000Z");
  expect(nextRun({ ...spec, repeat: "monthly", start: "2026-01-31T08:00" }, Date.parse("2026-02-02"))).toBe(
    "2026-02-28T00:00:00.000Z",
  );
  expect(
    nextRun(
      { ...spec, repeat: "daily", zone: "America/New_York", start: "2026-03-07T08:00" },
      Date.parse("2026-03-08"),
    ),
  ).toBe("2026-03-08T12:00:00.000Z");
  expect(nextRun({ ...spec, repeat: "once" }, Date.parse("2027-01-01"))).toBeNull();
});
const now = Date.parse("2026-12-30T04:00Z");
function job(): Job {
  return {
    id: "one",
    tenant_id: "a",
    version: 1,
    state: "active",
    next_at: "2026-12-14T00:00:00Z",
    retry_at: null,
    attempts: 0,
    payload: "sealed",
    last_at: null,
    result: null,
  };
}
it("acknowledging a published result never skips the next review or clears a retry", () => {
  const next_at = "2026-12-31T00:00:00.000Z",
    last_at = "2026-12-30T00:00:00.000Z";
  const row = { ...job(), next_at, last_at, result: "prior" };
  const daily = { ...spec, repeat: "daily" as const, briefing: true };
  expect(transition(row, daily, "done", now)).toMatchObject({
    next_at,
    last_at,
    state: "active",
    result: null,
    version: 2,
  });
  const retry = { ...row, attempts: 1, retry_at: "2026-12-31T00:15:00.000Z" };
  expect(transition(retry, daily, "done", Date.parse(next_at))).toMatchObject({ ...retry, version: 2, result: null });
  expect(transition({ ...row, result: null }, daily, "done", now).next_at).toBe("2027-01-01T00:00:00.000Z");
});
it("keeps new balances separate by currency and never counts missing receipts as unpaid", async () => {
  const schedule = { ...spec, briefing: true };
  let row = job();
  const rows = [{ paid: "0", currency: "PHP" }, { paid: "0.01", currency: "USD" }, { currency: "SGD" }].map(
    (x, id) => ({
      id: String(id),
      version: "1",
      ...parseLead({
        name: "Private",
        contact: "test@example.invalid",
        stage: "Won",
        source: "Store",
        paymentDue: "2026-12-29",
        amount: "10.25",
        ...x,
      })!,
    }),
  );
  await tick(
    row,
    now,
    () => schedule,
    (x) => x,
    async (_, n) => {
      row = n;
      return true;
    },
    async () => rows,
  );
  expect(row.result).toContain("Overdue: PHP 10.25");
  expect(row.result).toContain("Overdue: USD 10.24");
  expect(row.result).toContain("Verify receipts: 1");
  expect(row.result).not.toContain("SGD");
});
it("reads current tenant leads on each briefing, using the scheduled local date without customer details", async () => {
  let row = job(),
    paid = "10",
    calls = 0;
  const schedule = { ...spec, briefing: true, repeat: "daily" as const };
  expect(validate(schedule).briefing).toBe(true);
  expect(() => validate({ ...schedule, snapshot: { items: [], source: "x", asOf: "2026-12-01" } })).toThrow();
  const fire = (at: string) =>
    tick(
      row,
      Date.parse(at),
      () => schedule,
      (x) => x,
      async (_, n) => {
        row = n;
        return true;
      },
      async (tenant) => {
        calls++;
        if (tenant !== "a") throw Error();
        return ["Won", "Offer", "Do not contact", "Lost"].map((stage, id) => ({
          id: String(id),
          version: "1",
          ...parseLead({
            stage,
            name: "Private",
            contact: "private@example.invalid",
            source: "Other",
            next: "2026-12-29",
            ...(id === 0 ? { amount: "100", paid, currency: "PHP", paymentDue: "2026-12-31" } : {}),
          })!,
        }));
      },
    );
  await fire("2026-12-30T17:00Z");
  expect(row.result).toContain("2026-12-31");
  expect(row.result).toContain("Due today: PHP 90.00");
  expect(row.result).toContain("1 overdue");
  expect(row.result).toContain("Overdue offers or proposals: 1");
  expect(row.result).not.toMatch(/Private|@/i);
  paid = "100";
  await fire("2026-12-31T01:00Z");
  expect(calls).toBe(2);
  expect(row.result).not.toContain("PHP");
  await tick(
    row,
    Date.parse("2027-01-01T01:00Z"),
    () => schedule,
    (x) => x,
    async (_, n) => {
      row = n;
      return true;
    },
    async () => {
      throw Error("unavailable");
    },
  );
  expect(row.attempts).toBe(1);
  expect(row.last_at).toBe("2026-12-31T01:00:00.000Z");
});
it("coalesces missed runs and commits only one concurrent result per tenant and revision", async () => {
  let row = job(),
    writes = 0;
  const save = async (old: Job, updated: Job) => {
    if (old.version !== row.version || old.tenant_id !== row.tenant_id) return false;
    row = updated;
    writes++;
    return true;
  };
  const run = () =>
    tick(
      row,
      now,
      () => ({ ...spec, snapshot: { asOf: "2026-12-10", source: "Sheet 1", items: snapshot(runReport()) } }),
      (x) => x,
      save,
    );
  const runReport = () => analyse(table, columns(table.rows[0]!), "2026-12-13", "PHP", "MDY");
  await Promise.all([run(), run()]);
  await run();
  expect(writes).toBe(1);
  expect(row.next_at).toBe("2027-01-04T00:00:00.000Z");
  expect(row.result).toContain("PHP 200.00");
  expect(row.result).toContain("2026-12-10");
  await tick(
    { ...row, tenant_id: "b", next_at: "2026-12-01" },
    now,
    () => spec,
    (x) => x,
    save,
  );
  expect(writes).toBe(1);
});
it("backs off and stops after three failures", async () => {
  let row = job();
  const attempt = (time: number) =>
    tick(
      row,
      time,
      () => {
        throw Error("private");
      },
      (x) => x,
      async (_, n) => {
        row = n;
        return true;
      },
    );
  await attempt(now);
  await attempt(now);
  expect(row.attempts).toBe(1);
  await attempt(now + 3600000);
  await attempt(now + 7200000);
  expect(row.state).toBe("failed");
  expect(row.result).toBeNull();
});
it("does not chase settled or cancelled revisions of an earlier unpaid invoice", () => {
  const t = csv(
    "ID,Client,Due,Total,Paid,Status\n1,Jo,2026-01-01,100,0,open\n1,Jo,2026-01-01,100,100,paid\n2,Kay,2026-01-01,50,0,open\n2,Kay,2026-01-01,50,0,cancelled",
  );
  const result = analyse(t, columns(t.rows[0]!), "2026-02-01", "PHP", "MDY");
  expect(result.open).toHaveLength(0);
  expect(result.warnings.length).toBeGreaterThan(0);
});
it("rejects dates in incomplete mappings and keeps formula-looking CSV as inert text", () => {
  const t = csv("ID,Client,Due,Total,Status\na,=TEST,2026-12-01,45,Open");
  expect(() => analyse(t, columns(["ID"]), "2026-12-01", "PHP", "MDY")).toThrow();
  expect(analyse(t, columns(t.rows[0]!), "2026-12-02", "PHP", "MDY").actions[0]?.name).toBe("=TEST");
});
