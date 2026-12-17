import { expect, it } from "vitest";
import { inboxGuidance } from "../src/lib/workspaceGuidance";

it("distinguishes platform setup from missing Page access", () => {
  expect(inboxGuidance(false, false)).toContain("not configured");
  expect(inboxGuidance(true, false)).toContain("Connect Page inbox");
  expect(inboxGuidance(true, true)).toContain("read-only");
});
