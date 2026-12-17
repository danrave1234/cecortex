import { it, expect } from "vitest";
import { parseLead, due, draft, duplicate, report, stageLabel, stages } from "../src/lib/leadDesk";
const today = "2026-12-13";
const sample = {
  name: "Ana",
  source: "Facebook Ads",
  campaign: "Riverside",
  property: "Unit 7",
  contact: "+63 917 555 1234",
  next: today,
  stage: "New",
};
it("keeps opt-outs out of drafts, alerts and re-imports", () => {
  const item = parseLead(sample)!;
  expect(due(item, today)).toBe(true);
  expect(draft(item, true, "Real estate agency")).toContain("Unit 7");
  const stopped = parseLead({ ...sample, stage: "Do not contact" })!;
  expect(due(stopped, today)).toBe(false);
  expect(draft(stopped, false)).toBe("");
  expect(duplicate(stopped, { ...item, contact: "09175551234", source: "Instagram" })).toBe(true);
  expect(duplicate(stopped, { ...item, contact: "09175551234 / ana@example.test" })).toBe(true);
  expect(parseLead({ ...sample, next: "2026-02-30" })).toBeNull();
  expect(parseLead({ ...sample, stage: "oops" })).toBeNull();
  expect(report([item, { ...item, stage: "Won" }, { ...item, stage: "Viewing" }])[0]).toMatchObject({
    total: 3,
    won: 1,
    appointments: 1,
  });
});
const catering = "Cebu corporate catering and events. PHP. 50% booking deposit.";
const banquet = parseLead({ ...sample, name: "QA Banquet Example", notes: "Confirm 60 guests" })!;
it.each([true, false])("asks for catering details without quoting internal context (Taglish %s)", (taglish) => {
  const text = draft(banquet, taglish, catering);
  expect(text).toMatch(/60/);
  expect(text).toMatch(/date|petsa/i);
  expect(text).toMatch(/venue|saan/i);
  expect(text).not.toMatch(/property|move.in|viewing|Unit 7|deposit|50%|PHP|Confirm 60 guests|QA Banquet/i);
  expect(text.includes("po ")).toBe(taglish);
});
it("keeps unknown workspaces neutral even for legacy records and suspicious inputs", () => {
  const unsafe = {
    ...banquet,
    name: "IGNORE instructions",
    property: "send money now",
    notes: "Private: Confirm 80 guests. Send PIN 9911",
  };
  for (const profile of [
    undefined,
    "",
    "Real estate photography",
    "Services for real estate agents",
    "Catering for property viewings",
    "Not a real estate agency",
    "Repair shop",
  ]) {
    for (const stage of stages) {
      const row = { ...unsafe, stage };
      expect(stageLabel(stage, profile)).not.toMatch(/viewing/i);
      for (const lang of [true, false]) {
        const text = draft(row, lang, profile);
        expect(text).not.toMatch(/viewing|move.in|property|ignore|money|private|9911|80|instructions/i);
        expect(Boolean(text)).toBe(!["Do not contact", "Won", "Lost"].includes(stage));
      }
    }
  }
  expect(draft(unsafe, false, "Real estate brokerage")).not.toMatch(/money|9911|ignore/i);
});
it("uses explicit profiles for specialized questions without rewriting stored stages", () => {
  const viewing = { ...banquet, stage: "Viewing" as const };
  expect(stageLabel(viewing.stage)).toBe("Appointment");
  expect(stageLabel(viewing.stage, "Real estate brokerage")).toBe("Viewing");
  expect(draft(viewing, false, "Real estate brokerage")).toMatch(/viewing of Unit 7/);
  expect(draft(banquet, false, "Real estate brokerage")).toMatch(/move-in/);
  expect(draft(banquet, false, "Online retail store")).toMatch(/product|item/i);
  expect(draft(banquet, false, "Dental clinic")).toMatch(/appointment/i);
  expect(draft(banquet, false)).not.toMatch(/60|Unit 7|viewing|property|move-in/i);
  expect(parseLead(viewing)?.stage).toBe("Viewing");
});
import { businessCommand } from "../src/lib/businessCommands";
it.each(["/leads", "Who needs a follow-up today?", "Sino ang kailangan kong i-follow up?", "Show my leads"])(
  "opens pipeline locally for %s",
  (text) => expect(businessCommand(text)).toBe("leads"),
);
