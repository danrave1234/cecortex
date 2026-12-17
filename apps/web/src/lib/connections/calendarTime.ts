// A date is an all-day calendar value. Timed values must identify an instant
// without relying on the time zone of the browser or server parsing them.
const CALENDAR_TIME = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;

export function isValidCalendarTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const date = CALENDAR_TIME.exec(value)?.[1];
  if (!date || date.startsWith("0000") || !Number.isFinite(Date.parse(value))) return false;
  // Date.parse rolls a nonexistent day such as February 30 into the next month.
  return new Date(date).toISOString().slice(0, 10) === date;
}

/** The end of an all-day event is the first date outside the event. */
export function isValidCalendarRange(start: unknown, end: unknown, timeZone: unknown): boolean {
  if (!isValidCalendarTime(start) || !isValidCalendarTime(end)) return false;
  if ((start.length === 10) !== (end.length === 10) || Date.parse(start) >= Date.parse(end)) return false;
  if (typeof timeZone !== "string" || !/^[a-zA-Z][a-zA-Z0-9_+./-]{0,63}$/.test(timeZone)) return false;
  try {
    const zone = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" });
    // Check each end independently across daylight-saving changes. A Z timestamp
    // already specifies an absolute instant so it can be displayed in any zone.
    return [start, end].every((value) => {
      if (value.length === 10 || value.endsWith("Z")) return true;
      const offset = zone.formatToParts(new Date(value)).find((part) => part.type === "timeZoneName")?.value;
      return value.endsWith(offset === "GMT" ? "+00:00" : (offset ?? "invalid").replace(/^GMT/, ""));
    });
  } catch {
    return false;
  }
}
