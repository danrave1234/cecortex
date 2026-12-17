import { describe, expect, it } from "vitest";
import {
  copilotPromptsForLens,
  filterSlashCommands,
  groupTabsFor,
  lensMeta,
  matchExactStudioSlash,
} from "../src/lib/studioLenses";

describe("studio lenses and live slash palette", () => {
  it("groups lenses into operations, knowledge, and studio families", () => {
    expect(lensMeta("today").group).toBe("operations");
    expect(lensMeta("boards").group).toBe("operations");
    expect(lensMeta("memory").group).toBe("knowledge");
    expect(lensMeta("voice").group).toBe("studio");
    expect(lensMeta("none").group).toBe("focus");

    const opsWithoutLeads = groupTabsFor("operations", { leadsReady: false });
    expect(opsWithoutLeads.some((t) => t.lens === "leads")).toBe(false);
    const opsWithLeads = groupTabsFor("operations", { leadsReady: true });
    expect(opsWithLeads.some((t) => t.lens === "leads")).toBe(true);
  });

  it("filters slash commands live and gates optional lenses", () => {
    expect(filterSlashCommands("hello")).toEqual([]);
    expect(filterSlashCommands("/mem").map((c) => c.lens)).toEqual(["memory"]);
    expect(filterSlashCommands("/leads", { leadsReady: false })).toEqual([]);
    expect(filterSlashCommands("/leads", { leadsReady: true }).map((c) => c.lens)).toEqual(["leads"]);
    expect(filterSlashCommands("/usage", { hasCredits: false })).toEqual([]);
    expect(matchExactStudioSlash("/stage")).toBe("none");
    expect(matchExactStudioSlash("/memory")).toBe("memory");
  });

  it("provides contextual co-pilot prompts for active workspace lenses", () => {
    expect(copilotPromptsForLens("today").length).toBeGreaterThan(0);
    expect(copilotPromptsForLens("leads").length).toBeGreaterThan(0);
    expect(copilotPromptsForLens("memory").length).toBeGreaterThan(0);
    expect(copilotPromptsForLens("none")).toEqual([]);
  });
});
