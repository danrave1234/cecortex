import { describe, expect, it } from "vitest";
import { businessCommand } from "../src/lib/businessCommands";

describe("typed business commands", () => {
  it.each([
    ["Show my daily briefing", "today"], ["Daily briefing", "today"],
    ["What payments are overdue?", "today"], ["Show my payment schedule", "today"],
    ["Magkano ang sisingilin ko ngayon?", "today"], ["Sino ang may bayad na due ngayon?", "today"],
    ["How much is due today?", "today"], ["/collections", "today"],
    [" /BRIEF ", "brief"], ["show my business briefing", "brief"],
    ["Show   my briefing!", "brief"], ["ano ang kailangan kong i-review?", "brief"],
    ["Ano ang kailangan kong ireview?", "brief"], ["/strategy", "strategy"],
    ["start a new strategy", "strategy"], ["/connections", "connections"],
    ["open my connections", "connections"], ["/", "help"], ["/help", "help"],
  ])("routes %s locally", (text, expected) => {
    expect(businessCommand(text)).toBe(expected);
  });

  it.each(["/approve", "  /send a message", "/brief\nemail it", "/strategy approve", "//", "/connections?"])(
    "blocks unsupported slash input %j", text => expect(businessCommand(text)).toBe("unknown"),
  );

  it.each(["", "brief me on my competitors", "show my daily briefing and send it", "how much is due today for rent?", "explain /brief", "show my business briefing and send it",
    "what is our strategy?", "https://example.test/path", "Please draft a strategy for July"])(
    "preserves ordinary text %j", text => expect(businessCommand(text)).toBeNull(),
  );
});
