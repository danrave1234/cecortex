import { it, expect } from "vitest";
import { campaignReviews, parseLead, report, adScenario } from "../src/lib/leadDesk";
const win = (overrides: object = {}) =>
  parseLead({
    name: "QA",
    stage: "Won",
    contact: "qa@example.invalid",
    source: "Messenger",
    campaign: "Events",
    currency: "PHP",
    amount: "12500.50",
    paid: "5000",
    cost: "8000",
    ...overrides,
  })!;
it("surfaces exact campaign shortfalls before collection gaps, not missing or stale money", () => {
  const entry = (source: string, amount: string, basis = "1", currency = "PHP") => ({
    source,
    campaign: "Events",
    basis: "1",
    saved: { amount, currency, basis, version: "v" },
  });
  const entries = [
    entry("Store", "1000"),
    entry("Messenger", "5000"),
    entry("Old", "9000", "0"),
    entry("USD", "9999", "1", "USD"),
    entry("Good", "10"),
    entry("Missing", "100"),
  ];
  const index = Object.fromEntries(entries.map((e) => [JSON.stringify([e.source, e.campaign]), e]));
  const result = campaignReviews(
    entries.map((e) =>
      win({ source: e.source, paid: e.source === "Good" ? "12500.50" : e.source === "Missing" ? "" : "5000" }),
    ),
    index,
  );
  expect(result.map((x) => [x.source, x.reason, x.gap])).toEqual([
    ["Messenger", "shortfall", 49950],
    ["Store", "collections", 400000],
    ["Old", "changed", null],
    ["USD", "changed", null],
  ]);
  expect(JSON.stringify(result)).not.toMatch(/qa@example|contact|budget/);
});
it("counts spend once per campaign and distinguishes collections from sales", () => {
  const [row] = report([win(), win(), win({ source: "Store" })]);
  expect(adScenario(row, "9100.50")).toEqual({ currency: "PHP", remaining: -9950, collectedRemaining: -1510050 });
  expect(adScenario(row, "9001")).toMatchObject({ remaining: 0 });
  expect(adScenario(row, "0")).toMatchObject({ remaining: 900100 });
});
it("does not silently treat incomplete records or ambiguous input as zero", () => {
  const [row] = report([win({ paid: "" })]);
  expect(adScenario(row, "1000")).toEqual({ currency: "PHP", remaining: 350050, collectedRemaining: null });
  for (const s of ["", "-1", "0.001", "1,000", "1e2"]) expect(adScenario(row, s)).toBeUndefined();
  for (const extra of [{ cost: "" }, { amount: "", cost: "", paid: "" }, { currency: "USD" }])
    expect(adScenario(report([win(), win(extra)])[0], "1000")).toBeUndefined();
  expect(adScenario(report([win({ campaign: "" })])[0], "1000")).toBeUndefined();
});
