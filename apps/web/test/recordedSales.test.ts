import { it, expect } from "vitest";
import { parseLead, report, paymentReview, collectionBrief } from "../src/lib/leadDesk";
const base = { name: "Test", source: "Messenger", contact: "qa@example.invalid", budget: "900000", stage: "Won" };
it("separates overdue, today and seven future calendar days across years without mixing money", () => {
  const sale = (id: string, paymentDue: string, paid = "20", currency = "PHP") => ({
    ...parseLead({ ...base, amount: "100.25", currency, paid, paymentDue })!,
    version: "v",
    id,
  });
  const a = sale("a", "2026-12-29");
  const result = collectionBrief(
    [
      a,
      a,
      sale("b", "2026-12-30"),
      sale("c", "2027-01-06"),
      sale("d", "2027-01-07"),
      sale("e", "2026-12-31", "0", "USD"),
      sale("f", "2026-12-30", ""),
      sale("missing", "2027-01-03", ""),
      sale("g", ""),
      sale("h", "2026-12-29", "100.25"),
      sale("i", "2026-12-30", "0"),
      { ...a, id: "j", stage: "Lost" },
      { ...a, id: "k", stage: "Do not contact" },
    ],
    "2026-12-30",
  );
  expect(result.groups.map((g) => [g.when, g.currency, g.cents, g.rows.map((r) => r.id)])).toEqual([
    ["overdue", "PHP", 8025, ["a"]],
    ["today", "PHP", 18050, ["b", "i"]],
    ["upcoming", "PHP", 8025, ["c"]],
    ["upcoming", "USD", 10025, ["e"]],
  ]);
  expect(result).toMatchObject({ verify: 1, missingUpcoming: 1, undated: 1, end: "2027-01-06" });
  expect(JSON.stringify(result)).not.toMatch(/qa@example|budget|900000/);
});
it("classifies balances only by explicit payment date and known collections", () => {
  const sale = { ...base, amount: "100", currency: "PHP", paid: "20", next: "2020-01-01" };
  const check = (extra: object) => paymentReview(parseLead({ ...sale, ...extra })!, "2026-12-14");
  expect(check({})).toBe("undated");
  expect(check({ paymentDue: "2026-12-13" })).toBe("overdue");
  expect(check({ paymentDue: "2026-12-14", paid: "0" })).toBe("today");
  expect(check({ paymentDue: "2026-12-15" })).toBe("upcoming");
  expect(check({ paymentDue: "2026-12-13", paid: "100" })).toBeUndefined();
  expect(check({ paymentDue: "2026-12-13", paid: "" })).toBe("verify");
  expect(parseLead({ ...sale, paymentDue: "2026-02-29" })).toBeNull();
  expect(parseLead({ ...base, paymentDue: "2026-12-13", stage: "New" })).toBeNull();
});
it("totals only owner-recorded won amounts by currency, counting missing values separately", () => {
  const sale = (amount: string, currency = "PHP") => parseLead({ ...base, amount, currency })!;
  const [r] = report([
    sale("0.10"),
    sale("0.20"),
    sale("10", "USD"),
    sale("0"),
    parseLead(base)!,
    parseLead({ ...base, stage: "Lost" })!,
  ]);
  expect(r.sales).toEqual({ PHP: 30, USD: 1000 });
  expect(r.unpriced).toBe(1);
});
it("separates confirmed collections, unknowns and costs by currency without assuming profit", () => {
  const sale = (extra: object) => parseLead({ ...base, amount: "100.10", currency: "PHP", ...extra })!;
  const [r] = report([
    sale({ paid: "40.05", cost: "120" }),
    sale({ paid: "0" }),
    sale({ cost: "0" }),
    sale({ currency: "USD", paid: "100.10" }),
  ]);
  expect(r.finances.PHP).toMatchObject({
    count: 3,
    paidCount: 2,
    paid: 4005,
    balance: 16015,
    unpaid: 2,
    costCount: 2,
    cost: 12000,
    afterCost: 8020,
  });
  expect(r.finances.USD).toMatchObject({ paid: 10010, balance: 0, unpaid: 0, costCount: 0 });
  for (const extra of [
    { paid: "100.11" },
    { paid: "-1" },
    { cost: "-1" },
    { paid: "5", amount: "" },
    { cost: "1.001" },
    { paid: 12 },
  ])
    expect(sale(extra)).toBeNull();
});
it("compares collections and costs only for matching records after correction", () => {
  const calc = (paid: string) =>
    report([
      parseLead({ ...base, currency: "PHP", amount: "30000", paid, cost: "15000" })!,
      parseLead({ ...base, currency: "PHP", amount: "20000", paid: "20000" })!,
    ])[0].finances.PHP;
  expect(calc("10000")).toMatchObject({ matched: 1, collectedLessCost: -500000 });
  expect(calc("18000")).toMatchObject({ matched: 1, collectedLessCost: 300000 });
});
it("rejects malformed amounts, missing currency and sales on open inquiries", () => {
  for (const amount of ["-1", "1e2", "1.001", "0,50", "9999999999999999", "1,200"])
    expect(parseLead({ ...base, amount, currency: "PHP" })).toBeNull();
  expect(parseLead({ ...base, amount: "1" })).toBeNull();
  expect(parseLead({ ...base, amount: "1", currency: "USD", stage: "New" })).toBeNull();
});
