import { createHash } from "node:crypto";
import { clean, type Fields, type Provider } from "./boards";
import { validDay } from "./reports";

export type Remote = Fields & { id: string; etag: string };
export type Link = { id: string; base: Fields; account: string; user: string; confirmed: string };
export class CalendarError extends Error {}
const changed = () => new CalendarError("Calendar changed. Check again before deciding.");
const same = (a: Fields, b: Fields) => a.title === b.title && a.due === b.due;
export function compare(local: Fields, base: Fields | undefined, remote: Remote | null) {
  if (!remote) return base ? "missing" : "create";
  if (same(local, remote)) return "equal";
  if (!base) return "conflict";
  if (same(local, base)) return "pull";
  return same(remote, base) ? "push" : "conflict";
}
export const fingerprint = (...args: unknown[]) => createHash("sha256").update(JSON.stringify(args)).digest("hex");
const nextDay = (day: string) => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
const property = "String {2b451692-f35f-417f-b52b-b8b7bc37f100} Name CeCortexTask";

// The sync contract is a one-day all-day deadline. Never convert dates via the
// viewer's zone or silently reshape recurring, timed or shared meetings.
export function adapter(provider: Provider, token: string, mailbox: string, zone: string, key: string) {
  const google = provider === "google";
  const base = google
    ? "https://www.googleapis.com/calendar/v3/calendars/primary/events"
    : "https://graph.microsoft.com/v1.0/users/" + encodeURIComponent(mailbox) + "/events";
  const path = (id: string) => "/" + encodeURIComponent(id);
  async function request(suffix: string, body?: object, etag?: string) {
    const res = await fetch(base + suffix, {
      method: body ? (etag ? "PATCH" : "POST") : "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        ...(!google ? { Prefer: 'IdType="ImmutableId"' } : {}),
        ...(etag ? { "If-Match": etag } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!body && suffix.startsWith("/") && [404, 410].includes(res.status)) return null;
    if ([401, 403].includes(res.status)) throw new CalendarError("Reconnect calendar or check permissions.");
    if ([409, 412].includes(res.status)) throw changed();
    if (!res.ok) throw new CalendarError("Calendar unavailable. Check again later.");
    return res.json();
  }
  function parse(data: Record<string, any> | null): Remote | null {
    if (!data || data.status === "cancelled" || data.isCancelled) return null;
    const due = google ? data.start?.date : data.start?.dateTime?.slice(0, 10);
    const end = google ? data.end?.date : data.end?.dateTime?.slice(0, 10);
    const etag = google ? data.etag : data["@odata.etag"];
    if (
      !validDay(due) ||
      end !== nextDay(due) ||
      !etag ||
      !data.id ||
      (!google && !data.isAllDay) ||
      data.recurrence ||
      data.recurringEventId ||
      data.seriesMasterId ||
      data.attendees?.length
    )
      throw new CalendarError("Only private single-day deadlines without attendees can sync.");
    return { id: data.id, etag, title: clean(google ? data.summary : data.subject), due, zone };
  }
  async function get(id?: string) {
    if (id || google) return parse(await request(path(id || key)));
    // Recover a successful Outlook create even if the local commit was interrupted.
    const filter = "singleValueExtendedProperties/Any(ep: ep/id eq '" + property + "' and ep/value eq '" + key + "')";
    const data = await request("?$filter=" + encodeURIComponent(filter) + "&$top=2");
    if (!Array.isArray(data.value) || data.value.length > 1 || data["@odata.nextLink"]) throw changed();
    return parse(data.value[0]);
  }
  async function write(local: Fields, remote: Remote | null) {
    if (!validDay(local.due)) throw new CalendarError("Choose a deadline first.");
    const end = nextDay(local.due);
    const allDay = (day: string) => ({ dateTime: day + "T00:00:00", timeZone: zone });
    const body = google
      ? {
          summary: local.title,
          start: { date: local.due },
          end: { date: end },
          ...(!remote
            ? { id: key, visibility: "private", transparency: "transparent", reminders: { useDefault: false } }
            : {}),
        }
      : {
          subject: local.title,
          isAllDay: true,
          start: allDay(local.due),
          end: allDay(end),
          ...(!remote
            ? {
                transactionId: key,
                sensitivity: "private",
                showAs: "free",
                isReminderOn: false,
                singleValueExtendedProperties: [{ id: property, value: key }],
              }
            : {}),
        };
    const saved = parse(await request(remote ? path(remote.id) : "", body, remote?.etag));
    if (!saved || !same(saved, local) || (remote && saved.id !== remote.id)) throw changed();
    return saved;
  }
  return { get, write };
}

// One explicitly provisioned Microsoft 365 mailbox. Never accept a mailbox,
// application or tenant selector from the browser.
export async function calendarGrant(provider: Provider, user: string, tenant: string) {
  if (provider === "google") {
    try {
      const { boardGoogleGrant } = await import("./connections/google");
      const grant = await boardGoogleGrant(user, tenant);
      return { ...grant, mailbox: "primary" };
    } catch {
      throw new CalendarError("Connect Google Calendar with event access in Connections.");
    }
  }
  const {
    OUTLOOK_DIRECTORY_ID: directory,
    OUTLOOK_CLIENT_ID: client_id,
    OUTLOOK_CLIENT_SECRET: client_secret,
    OUTLOOK_MAILBOX: mailbox,
    OUTLOOK_WORKSPACE_ID: workspace,
    OUTLOOK_OWNER_ID: owner,
  } = process.env;
  if (!directory || !client_id || !client_secret || !mailbox || workspace !== tenant || owner !== user)
    throw new CalendarError("Outlook is not configured for this owner and workspace.");
  const response = await fetch(
    "https://login.microsoftonline.com/" + encodeURIComponent(directory) + "/oauth2/v2.0/token",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
      body: new URLSearchParams({
        client_id,
        client_secret,
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      }),
    },
  );
  const token = response.ok ? (await response.json()).access_token : null;
  if (!token) throw new CalendarError("Outlook authorization failed. Check the mailbox configuration.");
  return { token, mailbox, account: mailbox };
}
