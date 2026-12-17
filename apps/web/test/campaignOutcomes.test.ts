import { expect, it } from "vitest";
import { report, parseLead, type Lead } from "../src/lib/leadDesk";
const day = "2026-12-13";
const lead = (stage: Lead["stage"], next = "2026-12-12", source = "Facebook Ads") =>
  parseLead({ name: "Lee", contact: "qa@example.invalid", source, campaign: "Holiday", stage, next, budget: "45000" })!;
it("separates decisions, open leads and opt-outs by exact campaign and source", () => {
  const rows = report(
    [
      lead("Won"),
      lead("Lost"),
      lead("Lost"),
      lead("Do not contact"),
      lead("Offer"),
      lead("Qualified", day),
      lead("New", ""),
      lead("Viewing", "2026-12-14"),
      lead("New", "", "Instagram"),
    ],
    day,
  );
  expect(rows).toHaveLength(2);
  expect(rows.find((r) => r.source === "Facebook Ads")).toMatchObject({
    won: 1,
    lost: 2,
    closed: 3,
    winRate: 33,
    open: 4,
    optedOut: 1,
    overdue: 1,
    today: 1,
    undated: 1,
    total: 8,
  });
  expect(rows.find((r) => r.source === "Instagram")).toMatchObject({ closed: 0, winRate: null, overdue: 0 });
  expect(JSON.stringify(rows)).not.toMatch(/45000|qa@example/);
});
it("distinguishes zero wins from no decisions", () => {
  expect(report([lead("Lost")], day)[0].winRate).toBe(0);
  expect(report([lead("Do not contact")], day)[0].winRate).toBeNull();
});
