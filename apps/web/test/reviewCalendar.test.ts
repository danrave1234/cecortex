import { describe, expect, it } from "vitest";
import { reviewCalendar } from "../src/lib/reviewCalendar";

const now = new Date("2026-12-13T01:02:03.987+08:00");
const unfold = (ics: string) => ics.replace(/\r\n /g, "");

describe("strategy review calendar", () => {
  it("exports one all-day event with a UTC timestamp and CRLF throughout", () => {
    const ics = reviewCalendar("Hiring", "2026-12-13", "plan-1", now);
    expect(ics.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    const lines = unfold(ics).split("\r\n");
    expect(lines.slice(0, 1)).toEqual(["BEGIN:VCALENDAR"]);
    expect(lines.slice(-3)).toEqual(["END:VEVENT", "END:VCALENDAR", ""]);
    expect(lines.filter((line) => line.startsWith("BEGIN:"))).toEqual(["BEGIN:VCALENDAR", "BEGIN:VEVENT"]);
    expect(lines).toContain("VERSION:2.0");
    expect(lines.some((line) => /^PRODID:.+/.test(line))).toBe(true);
    expect(lines).toContain("SUMMARY:Review: Hiring");
    expect(lines).toContain("DTSTAMP:20261212T170203Z");
    expect(lines).toContain("DTSTART;VALUE=DATE:20261213");
    expect(lines).toContain("DTEND;VALUE=DATE:20261214");
    expect(now.toISOString()).toBe("2026-12-12T17:02:03.987Z");
  });

  it.each([
    ["2024-02-28", "20240229"],
    ["2024-02-29", "20240301"],
    ["2100-02-28", "21000301"],
    ["2026-12-31", "20270101"],
    ["2026-03-08", "20260309"],
    ["0099-12-31", "01000101"],
  ])("uses the exclusive day after %s", (day, end) => {
    expect(reviewCalendar("Plan", day, "abc", now)).toContain("DTEND;VALUE=DATE:" + end + "\r\n");
  });

  it.each([
    "2025-02-29",
    "2026-04-31",
    "2026-13-01",
    "0000-01-01",
    "2024-2-01",
    "2026-01-01T00:00:00Z",
    "2026-01-01\n",
    "9999-12-31",
    "",
  ])("rejects %j", (day) => {
    expect(() => reviewCalendar("Plan", day, "abc", now)).toThrow(RangeError);
  });

  it("rejects invalid timestamps", () => {
    expect(() => reviewCalendar("Plan", "2026-01-01", "abc", new Date(NaN))).toThrow(RangeError);
  });

  it("keeps an event's identity on edits without allowing injected properties", () => {
    const id = "x,\r\nATTENDEE:guest;\\雪";
    const title = "Q1, Q2; C:\\plans\r\nBEGIN:VALARM\rURL:bad\nORGANIZER:fake\u0000";
    const lines = unfold(reviewCalendar(title, "2026-01-01", id, now)).split("\r\n");
    expect(lines).toContain(String.raw`SUMMARY:Review: Q1\, Q2\; C:\\plans\nBEGIN:VALARM\nURL:bad\nORGANIZER:fake`);
    expect(lines.some((line) => /^(ATTENDEE|ORGANIZER|URL|BEGIN:VALARM|TRIGGER|ACTION)[:;]/i.test(line))).toBe(false);
    const uid = lines.find((line) => line.startsWith("UID:"));
    expect(uid).toMatch(/^UID:[A-Za-z0-9_.@%-]+$/);
    expect(unfold(reviewCalendar("Edited", "2026-04-01", id, new Date(0))).split("\r\n")).toContain(uid);
    expect(unfold(reviewCalendar("Edited", "2026-04-01", "x", now)).split("\r\n")).not.toContain(uid);
  });

  it("folds long UTF-8 text and IDs at 75 octets including continuation whitespace", () => {
    const title = "x".repeat(57) + "🚀成長é ".repeat(50);
    const ics = reviewCalendar(title, "2026-01-01", "long".repeat(100), now);
    expect(ics).toContain("\r\n ");
    for (const line of ics.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
      expect(line).not.toMatch(/[\uD800-\uDFFF]/u);
    }
    expect(unfold(ics).split("\r\n")).toContain("SUMMARY:Review: " + title);
  });
});
