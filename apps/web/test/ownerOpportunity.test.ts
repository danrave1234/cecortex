import { expect, it } from "vitest";
import { priorityFollowUps, opportunity, type SavedLead } from "../src/lib/leadDesk";
const today = "2026-12-13";
const row = (id: string, stage: SavedLead["stage"], next = "2026-12-12", source = "Messenger"): SavedLead => ({
  id,
  name: "Jordan",
  version: "1",
  source,
  campaign: "Holiday",
  stage,
  next,
  contact: id + "@example.invalid",
  notes: "private",
  property: "",
  externalId: "",
  budget: "50000",
});
it("lists all overdue proposals and qualified leads, excluding later opt-outs, undated and closed records", () => {
  const rows = [
    row("a", "Qualified", "2026-11-01"),
    row("b", "Offer"),
    row("c", "Offer", "2026-12-02", "Store"),
    row("d", "Offer", today),
    row("e", "Qualified", ""),
    row("f", "Offer"),
    row("f", "Do not contact"),
    row("g", "Won"),
    row("h", "Lost"),
    row("i", "New"),
    row("j", "Offer", "2027-01-01"),
  ];
  const list = priorityFollowUps(rows, today);
  expect(list.map((x) => x.id)).toEqual(["c", "b", "a"]);
  expect(JSON.stringify(list)).not.toMatch(/50000|private|example.invalid/);
  expect(list[0]).toMatchObject({ source: "Store", campaign: "Holiday", next: "2026-12-02" });
});
it("surfaces a missed proposal beyond the first four contacts and counts only that campaign and source", () => {
  const leads = [
    ...Array.from({ length: 5 }, (_, i) => row(String(i), "New", "2026-12-01", "Store")),
    row("a", "Qualified"),
    row("b", "Offer"),
    row("c", "Lost"),
    row("d", "Do not contact"),
    row("e", "Won"),
    row("f", "Offer", today),
    row("g", "New", ""),
    row("h", "Offer", "2026-12-18"),
  ];
  const pick = opportunity(leads, today);
  expect(pick).toMatchObject({ id: "b", overdue: 2, open: 5, reason: "overdue", stage: "Offer" });
  expect(JSON.stringify(pick)).not.toMatch(/50000|private|example.invalid/);
});
it("does not recommend future, opted-out or closed inquiries", () => {
  expect(
    opportunity(
      [row("a", "Offer", "2027-01-01"), row("b", "Won"), row("c", "Lost"), row("d", "Do not contact")],
      today,
    ),
  ).toBeUndefined();
});
it("separates unscheduled inquiries from overdue follow-ups and handles missing campaigns", () => {
  const item = { ...row("a", "New", ""), campaign: "" };
  expect(opportunity([item], today)).toMatchObject({ reason: "unscheduled", overdue: 0, open: 1 });
  expect(opportunity([item, row("b", "Viewing", today)], today)).toMatchObject({ id: "b", reason: "today" });
});
