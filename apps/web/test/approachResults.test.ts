import { it, expect } from "vitest";
import { methodComparison, parseLead, report, type Lead } from "../src/lib/leadDesk";
const row = (stage: Lead["stage"], approach = "", source = "Store", campaign = "Winter") =>
  parseLead({ name: "QA", contact: "qa@example.invalid", source, campaign, stage, approach })!;
it("flags an observed gap only for two common methods with complete coverage inside one named campaign", () => {
  const group = (method: string, wins: number, n = 10) =>
    Array.from({ length: n }, (_, i) => row(i < wins ? "Won" : "Lost", method));
  const a = group("Phone call", 8),
    b = group("Site visit", 5);
  const compare = (rows: Lead[]) => methodComparison(report(rows)[0]!);
  const result = compare([...a, ...b, row("Offer"), row("Do not contact")]);
  expect(result).toMatchObject({
    higher: { label: "Phone call", won: 8, closed: 10 },
    lower: { label: "Site visit", won: 5, closed: 10 },
    gap: 30,
  });
  expect(JSON.stringify(result)).not.toMatch(/QA|example.invalid|budget/);
  expect(compare([...a, ...b.slice(1), row("Lost", "Site visit", "Messenger")])).toBeUndefined();
  expect(compare([...a, ...b, row("Lost")])).toBeUndefined();
  expect(compare([...a, ...group("Site visit", 7)])).toBeUndefined();
  expect(compare([...a, ...group("No follow-up", 0)])).toBeUndefined();
  expect(compare([...a, ...b].map((r) => ({ ...r, campaign: "" })))).toBeUndefined();
  expect(compare([...a, ...group("Site visit", 8), ...group("Product demo", 0, 9)])).toBeUndefined();
});
it("keeps the recorded approach through a stage change and rejects unsupported labels", () => {
  const open = row("Offer", "Personalized quote");
  expect(parseLead({ ...open, stage: "Won" })?.approach).toBe("Personalized quote");
  expect(row("Lost", "arbitrary")).toBeNull();
  expect(row("New").approach).toBeUndefined();
});
it("counts closed outcomes by approach within the exact campaign and source without treating missing tags as losses", () => {
  const a = "Personalized quote";
  const rows = [
    row("Won", a),
    row("Lost", a),
    row("Offer", a),
    row("Do not contact", a),
    row("Won"),
    row("Lost", "Phone call"),
    row("Won", a, "Messenger"),
    row("Lost", a, "Store", "Winter Plus"),
  ];
  const current = () => report(rows).find((r) => r.source === "Store" && r.campaign === "Winter")!;
  expect(current().untagged).toBe(1);
  expect(current().approaches).toEqual(
    expect.arrayContaining([
      { label: a, won: 1, lost: 1, closed: 2, winRate: 50 },
      { label: "Phone call", won: 0, lost: 1, closed: 1, winRate: 0 },
    ]),
  );
  rows[1] = row("Won", "Phone call");
  expect(current().approaches.find((x) => x.label === a)).toMatchObject({ won: 1, lost: 0, closed: 1, winRate: 100 });
});
