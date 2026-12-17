import { active, priorityFollowUps, collectionBrief, type SavedLead } from "./leadDesk";
import { totals, validDay, type Balance } from "./reports";

export type Snapshot = { source: string; asOf: string; items: Balance[] };
export type Schedule = {
  title: string;
  start: string;
  zone: string;
  repeat: "once" | "daily" | "weekly" | "monthly";
  snapshot?: Snapshot;
  briefing?: boolean;
};
export type Job = {
  id: string;
  tenant_id: string;
  version: number;
  state: "active" | "paused" | "done" | "failed" | "cancelled";
  next_at: string | null;
  retry_at: string | null;
  attempts: number;
  payload: string;
  result: string | null;
  last_at: string | null;
};
export type PublicTask = Omit<Job, "tenant_id" | "payload"> &
  ({ unreadable?: false; schedule: Omit<Schedule, "snapshot">; source?: string; asOf?: string } | { unreadable: true });

function clock(zone: string) {
  if (!/^[a-zA-Z0-9_+/-]{1,70}$/.test(zone)) throw Error("Select a time zone.");
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return (ms: number) => fmt.format(ms).replace(" ", "T");
}
export function validate(s: Schedule): Schedule {
  if (
    !s ||
    typeof s.title !== "string" ||
    !s.title.trim() ||
    s.title.length > 90 ||
    typeof s.zone !== "string" ||
    typeof s.start !== "string" ||
    !validDay(s.start.slice(0, 10)) ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.start) ||
    !["once", "daily", "weekly", "monthly"].includes(s.repeat)
  )
    throw Error("Check task details.");
  clock(s.zone);
  const out: Schedule = { title: s.title.trim(), zone: s.zone, repeat: s.repeat, start: s.start };
  if ((s.briefing !== undefined && typeof s.briefing !== "boolean") || (s.briefing && s.snapshot))
    throw Error("Choose one review source.");
  if (s.briefing) out.briefing = true;
  if (s.snapshot) {
    const { items, asOf, source } = s.snapshot;
    if (
      !validDay(asOf) ||
      typeof source !== "string" ||
      !source.trim() ||
      source.length > 200 ||
      !Array.isArray(items) ||
      items.length > 1000
    )
      throw Error("Invalid snapshot.");
    out.snapshot = {
      asOf,
      source,
      items: items.map(({ due, currency, cents }) => {
        if (
          !validDay(due) ||
          typeof currency !== "string" ||
          !/^[A-Z]{3}$/.test(currency) ||
          !Number.isSafeInteger(cents) ||
          cents <= 0 ||
          cents >= 1e12
        )
          throw Error("Invalid balance.");
        return { due, currency, cents };
      }),
    };
  }
  return out;
}

// Anchor to the original wall clock. Clamp short months, skip nonexistent DST times.
export function nextRun(s: Schedule, after: number): string | null {
  const local = clock(s.zone);
  const base = Date.parse(s.start + "Z"),
    anchor = new Date(base);
  const interval = s.repeat === "weekly" ? 7 : 1;
  const elapsed = Date.parse(local(after) + "Z") - base;
  const first =
    s.repeat === "once"
      ? 0
      : Math.max(0, Math.floor(elapsed / 86400000 / (s.repeat === "monthly" ? 31 : interval)) - 1);
  for (let i = first; i < first + 500; i++) {
    if (i && s.repeat === "once") return null;
    const target = new Date(base);
    if (s.repeat === "monthly") {
      target.setUTCMonth(anchor.getUTCMonth() + i + 1, 0);
      target.setUTCDate(Math.min(anchor.getUTCDate(), target.getUTCDate()));
    } else target.setUTCDate(anchor.getUTCDate() + interval * i);
    let utc = target.getTime();
    for (let j = 0; j < 4; j++) {
      const delta = target.getTime() - Date.parse(local(utc) + "Z");
      if (!delta) {
        if (utc > after) return new Date(utc).toISOString();
        break;
      }
      utc += delta;
    }
  }
  throw Error("Cannot resolve next run.");
}
export function transition(row: Job, s: Schedule, action: string, now: number): Job {
  // A completed result belongs to the prior occurrence, not the next scheduled one.
  if (action === "done" && row.result) return { ...row, version: row.version + 1, result: null };
  const next = { ...row, version: row.version + 1, attempts: 0, retry_at: null };
  if (action === "cancel") return { ...next, state: "cancelled", payload: "", result: null, next_at: null };
  if (action === "pause") return { ...next, state: "paused" };
  const after = action === "done" && row.next_at ? Math.max(now, Date.parse(row.next_at)) : now;
  const next_at = nextRun(s, after);
  if (action === "resume" && s.repeat === "once" && !next_at)
    return { ...next, state: "active", next_at: new Date(now).toISOString() };
  if (action === "done")
    return { ...next, state: next_at ? "active" : "done", next_at, last_at: new Date(now).toISOString(), result: null };
  if (!next_at) throw Error("Choose a future time.");
  return { ...next, state: "active", next_at };
}

function leadSummary(rows: SavedLead[], day: string) {
  if (rows.length > 500) throw Error("Incomplete lead list");
  const open = rows.filter(active),
    c = collectionBrief(rows, day);
  const lines = [
    `Lead briefing · ${day}`,
    `Follow-ups: ${open.filter((x) => x.next && x.next < day).length} overdue, ${open.filter((x) => x.next === day).length} today, ${open.filter((x) => !x.next).length} unscheduled.`,
  ];
  const priority = priorityFollowUps(rows, day);
  const offers = priority.filter((x) => x.stage === "Offer").length;
  if (offers) lines.push(`Overdue offers or proposals: ${offers}`);
  if (priority.length > offers) lines.push(`Overdue qualified leads: ${priority.length - offers}`);
  if (priority.length) lines.push("Included in overdue follow-ups. Check for replies before contacting anyone.");
  for (const g of c.groups) {
    const label = { overdue: "Overdue", today: "Due today", upcoming: "Next 7 days" }[g.when];
    lines.push(`${label}: ${g.currency} ${(g.cents / 100).toFixed(2)}`);
  }
  if (!c.groups.length) lines.push(`No recorded balances scheduled through ${c.end}.`);
  if (c.verify) lines.push(`Verify receipts: ${c.verify}`);
  if (c.missingUpcoming) lines.push(`Upcoming with unknown collections: ${c.missingUpcoming}`);
  if (c.undated) lines.push(`Undated balances: ${c.undated}`);
  return lines.join(" · ") + " · Open Today for current records. Balances are not guaranteed receipts.";
}
// No external effects. The version-checked update publishes the result and advances
// the schedule together. A missed series runs once using the current local day.
export async function tick(
  row: Job,
  now: number,
  decode: () => Schedule,
  encode: (text: string) => string,
  commit: (old: Job, next: Job) => Promise<boolean>,
  load?: (tenant: string) => Promise<SavedLead[]>,
) {
  if (
    row.state !== "active" ||
    !row.next_at ||
    Date.parse(row.next_at) > now ||
    (row.retry_at && Date.parse(row.retry_at) > now)
  )
    return false;
  let next: Job;
  try {
    const s = validate(decode()),
      day = clock(s.zone)(now).slice(0, 10);
    const snap = s.snapshot;
    if (s.briefing && !load) throw Error("Lead data unavailable");
    const result = s.briefing
      ? leadSummary(await load!(row.tenant_id), day)
      : snap
        ? "Snapshot as of " +
          snap.asOf +
          " · " +
          (snap.asOf < day ? "Stale. Verify payments. " : "") +
          totals(snap.items, day)
        : "Review due · " + day;
    const next_at = nextRun(s, now);
    next = {
      ...row,
      version: row.version + 1,
      last_at: new Date(now).toISOString(),
      result: encode(result),
      attempts: 0,
      retry_at: null,
      state: next_at ? "active" : "done",
      next_at,
    };
  } catch {
    const attempts = row.attempts + 1;
    next = {
      ...row,
      version: row.version + 1,
      attempts,
      state: attempts >= 3 ? "failed" : "active",
      retry_at: attempts >= 3 ? null : new Date(now + attempts * 900000).toISOString(),
    };
  }
  return commit(row, next);
}
