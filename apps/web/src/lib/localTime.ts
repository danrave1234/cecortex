/**
 * Dates and times as the person living in a time zone sees them. A deadline is "today" by their
 * calendar, not the server's, so every "which day is it" question goes through here.
 */

/** The date in a time zone, YYYY-MM-DD. */
export function localDay(timeZone: string, at: Date | number = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone }).format(at);
}

/** The date and minute in a time zone, "YYYY-MM-DD HH:MM". */
export function localMinute(timeZone: string, at: Date | number = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
}

/**
 * The moment written out with its offset, for the model to work dates out from:
 * "Thursday, 10 December 2026 at 09:40, Asia/Manila (UTC+08:00)".
 */
export function localNow(timeZone: string, now: Date = new Date()): string {
  const when = now.toLocaleString("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const offset =
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(now)
      .find((p) => p.type === "timeZoneName")
      ?.value.replace("GMT", "UTC") || "UTC";
  return `${when}, ${timeZone} (${offset === "UTC" ? "UTC+00:00" : offset})`;
}
