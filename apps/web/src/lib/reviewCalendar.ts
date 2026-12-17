import { isValidCalendarTime } from "./connections/calendarTime";

const utf8 = new TextEncoder();

function escapeText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[\\;,]/g, "\\$&")
    .replace(/\r\n?|\n/g, "\\n");
}

// Encode the record ID alone so edits and rescheduling preserve the same UID.
function reviewUid(id: string): string {
  let bytes = "";
  for (const byte of utf8.encode(id)) bytes += String.fromCharCode(byte);
  const key = btoa(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return "strategy-review-" + key + "@cecortex.vercel.app";
}

// RFC 5545 counts octets, including the space at the start of a continuation.
function fold(line: string): string {
  let output = "";
  let length = 0;
  for (const character of line) {
    const size = utf8.encode(character).length;
    if (length + size > 75) {
      output += "\r\n ";
      length = 1;
    }
    output += character;
    length += size;
  }
  return output;
}

export function reviewCalendar(title: string, day: string, id: string, now: Date): string {
  if (day.length !== 10 || !isValidCalendarTime(day) || day === "9999-12-31") {
    throw new RangeError("Expected a valid YYYY-MM-DD review date with a four-digit next year.");
  }
  const end = new Date(day + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 1);
  const stamp = now.toISOString();
  if (stamp.startsWith("0000") || !/^\d{4}-/.test(stamp)) {
    throw new RangeError("Expected a timestamp with a year between 0001 and 9999.");
  }

  return (
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//CeCortex//Strategy Review//EN",
      "BEGIN:VEVENT",
      "UID:" + reviewUid(id),
      "DTSTAMP:" + stamp.slice(0, 19).replace(/[-:]/g, "") + "Z",
      "DTSTART;VALUE=DATE:" + day.replaceAll("-", ""),
      "DTEND;VALUE=DATE:" + end.toISOString().slice(0, 10).replaceAll("-", ""),
      "SUMMARY:Review: " + escapeText(title),
      "END:VEVENT",
      "END:VCALENDAR",
    ]
      .map(fold)
      .join("\r\n") + "\r\n"
  );
}
