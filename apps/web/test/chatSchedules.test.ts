import { beforeEach, describe, expect, it, vi } from "vitest";

const change = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/reviewStore", () => ({ changeTask: change }));

import { parseScheduleRequest, scheduleLabel, scheduleReview } from "../src/lib/chat/schedules";

const request = {
  title: "Review overdue deposits",
  start: "2026-12-21T09:00",
  repeat: "weekly" as const,
  briefing: false,
};

beforeEach(() => change.mockReset());

describe("a schedule the model asked for", () => {
  it("keeps the local minute and drops seconds or an offset", () => {
    expect(
      parseScheduleRequest({
        taskTitle: "  Review   overdue deposits ",
        taskStart: "2026-12-21T09:00:00+08:00",
        taskRepeat: "weekly",
        taskBriefing: false,
      }),
    ).toEqual(request);
  });

  it.each([
    [{ taskTitle: "", taskStart: "2026-12-21T09:00", taskRepeat: "weekly" }],
    [{ taskTitle: "Review", taskStart: "next Monday", taskRepeat: "weekly" }],
    [{ taskTitle: "Review", taskStart: "2026-12-21", taskRepeat: "weekly" }],
    [{ taskTitle: "Review", taskStart: "2026-12-21T09:00", taskRepeat: "hourly" }],
    [null],
  ])("refuses a request it cannot place in time: %j", (raw) => {
    expect(parseScheduleRequest(raw)).toBeNull();
  });

  it("cuts a long title to what the scheduler accepts and reads briefing strictly", () => {
    const parsed = parseScheduleRequest({
      taskTitle: "x".repeat(200),
      taskStart: "2026-12-21T09:00",
      taskRepeat: "once",
      taskBriefing: "yes",
    });
    expect(parsed?.title).toHaveLength(90);
    expect(parsed?.briefing).toBe(false);
  });

  it("labels when it runs", () => {
    expect(scheduleLabel(request)).toBe("Every week · Mon 21 Dec, 09:00");
    expect(scheduleLabel({ ...request, repeat: "once", start: "2027-01-02T14:30" })).toBe("Once · Sat 2 Jan, 14:30");
  });
});

describe("scheduling a review", () => {
  it("creates it in the user's time zone and shows what was set", async () => {
    change.mockResolvedValueOnce(true);
    const outcome = await scheduleReview("workspace", request, "Asia/Manila", 1);
    expect(change).toHaveBeenCalledWith(
      "workspace",
      {
        action: "create",
        approve: false,
        schedule: {
          title: "Review overdue deposits",
          start: "2026-12-21T09:00",
          zone: "Asia/Manila",
          repeat: "weekly",
        },
      },
      1,
    );
    expect(outcome).toMatchObject({
      ok: true,
      card: {
        type: "used_tool",
        label: "Scheduled a review",
        detail: "Review overdue deposits · Every week · Mon 21 Dec, 09:00",
      },
    });
    expect(outcome.spokenReply).toBeUndefined();
  });

  it("approves a briefing only when the request carries one", async () => {
    change.mockResolvedValueOnce(true);
    const outcome = await scheduleReview("workspace", { ...request, briefing: true }, "UTC");
    expect(change.mock.calls[0]![1]).toMatchObject({ approve: true, schedule: { briefing: true } });
    expect(outcome.card).toMatchObject({ label: "Scheduled a briefing" });
  });

  it("never says it was set when the scheduler refused or could not be reached", async () => {
    change.mockResolvedValueOnce(false);
    expect(await scheduleReview("workspace", request, "UTC")).toMatchObject({
      ok: false,
      card: { failed: true, label: "Not scheduled" },
    });
    change.mockRejectedValueOnce(new Error("Choose a future time."));
    expect(await scheduleReview("workspace", request, "UTC")).toMatchObject({
      ok: false,
      card: { detail: "Choose a future time." },
      spokenReply: "That time has passed. Give me a later one.",
    });
    change.mockRejectedValueOnce(new Error("Task storage unavailable at db.internal:5432"));
    const down = await scheduleReview("workspace", request, "UTC");
    expect(down.ok).toBe(false);
    expect(JSON.stringify(down)).not.toMatch(/db\.internal/);
  });
});
