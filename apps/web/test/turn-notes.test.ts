import { expect, it } from "vitest";
import { turnNotes } from "../src/lib/turnNotes";
import type { WorkspaceNote } from "../src/lib/workspaceNotes";

const note = (body: string, title = "Team meeting"): WorkspaceNote => ({
  id: "n",
  body,
  title,
  createdAt: "",
  updatedAt: "",
  source: "user",
});
it("never resurfaces superseded or deleted evidence", () => {
  const earlier = { ...note("Linden stock is 55"), updatedAt: "2026-12-11" };
  const corrected = { ...note("Linden stock is 43"), updatedAt: "2026-12-17" };
  expect(turnNotes("Linden stock", [earlier, corrected])).toEqual([corrected]);
  expect(turnNotes("Linden stock", [earlier, { ...corrected, body: "Withdrawn" }])).toEqual([]);
  expect(turnNotes("Linden stock", [])).toEqual([]);
});
it("finds a late match while retaining the approval status and the same excerpt budget", () => {
  const status = "Status: Proposed — not approved for execution.";
  const source = note(`${status}\n${"background ".repeat(120)}\nLinden delivery: Tuesdays only.`);
  const [hit] = turnNotes("When is the Linden delivery?", [source, source]);
  expect(hit?.body).toContain("Linden delivery: Tuesdays only.");
  expect(hit?.body).toContain(status);
  expect(hit!.body.length).toBeLessThanOrEqual(300);
  expect(source.body.length).toBeGreaterThan(1000);
  expect(turnNotes("Linden", [source, source])).toHaveLength(1);
});
