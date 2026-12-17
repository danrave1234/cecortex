import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidCalendarRange, isValidCalendarTime } from "../src/lib/connections/calendarTime";
import {
  createCalendarEvent,
  createGmailDraft,
  googleCapabilities,
  googleStatus,
  GOOGLE_SCOPES,
  readEmail,
  searchEmail,
  sendGmail,
  SendLimitReached,
} from "../src/lib/connections/google";
import { availableGoogleTools, runGoogleTool } from "../src/lib/connections/googleTools";

const account = "owner@example.org";
const scope = "https://www.googleapis.com/auth/";
const email = { to: "buyer@example.com", subject: "Viewing", body: "Tomorrow works." };
const event = { title: "Viewing", start: "2026-12-14T10:00+08:00", end: "2026-12-14T11:00+08:00", timeZone: "Asia/Manila" };
const provider = vi.fn();
function freshConnection() {
  return {
    id: "connection", user_id: "user", tenant_id: "shop", provider: "google", account_email: account,
    status: "active", scopes: [...GOOGLE_SCOPES] as string[], refresh_token_enc: "example-refresh",
    access_token_enc: "example-access", access_token_expires_at: "2099-01-01", updated_at: "1",
    metadata: { retained: true } as { retained: boolean; sent?: { day: string; count: number } },
  };
}
let row = freshConnection();
let reads = 0;
let failUpdate = false;

// Apply the same user, tenant and version predicates as the database. A stale
// optimistic write returns zero rows, even when both callers read the same version.
vi.mock("../src/lib/supabase/server", () => ({
  createAdminClient: () => ({
    from: () => {
      let update: Partial<typeof row> | undefined;
      const filters = new Map<keyof typeof row, unknown>();
      return {
        select() { return this; },
        update(value: Partial<typeof row>) { update = value; return this; },
        eq(field: keyof typeof row, value: unknown) { filters.set(field, value); return this; },
        async maybeSingle() {
          if ([...filters].some(([key, value]) => row[key] !== value)) return { data: null };
          if (update) {
            if (failUpdate) return { data: null, error: { message: "database unavailable" } };
            row = { ...row, ...update, updated_at: String(Number(row.updated_at) + 1) };
          } else reads++;
          return { data: { ...row } };
        },
      };
    },
  }),
}));
vi.mock("../src/lib/connections/secretBox", () => ({
  openSecret: (x: string) => x, sealSecret: (x: string) => x, secretBoxReady: () => true,
}));

beforeEach(() => {
  row = freshConnection();
  reads = 0;
  failUpdate = false;
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-secret");
  vi.stubGlobal("fetch", provider);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Google account boundaries", () => {
  it("exposes only the granted read tools and recognizes compose plus a read-only calendar", async () => {
    row.scopes = [scope + "gmail.compose", scope + "calendar.events.readonly"];
    const result = await googleStatus("user", "shop");
    expect(result.complete).toBe(false);
    expect(result.capabilities).toEqual({
      readEmail: false, draftEmail: true, sendEmail: true, readCalendar: true, createEvent: false,
    });
    expect(availableGoogleTools(result.capabilities).map((tool) => tool.function.name)).toEqual(["calendar_events"]);
    expect(googleCapabilities([scope + "gmail.send"])).toMatchObject({ draftEmail: false, readEmail: false, sendEmail: true });
    await expect(readEmail("user", "shop", "id")).rejects.toMatchObject({ reason: "missing_scope" });
    await expect(createCalendarEvent("user", "shop", event)).rejects.toMatchObject({ reason: "missing_scope" });
    expect(provider).not.toHaveBeenCalled();
  });

  it("blocks all reviewed actions after a different Google account is connected", async () => {
    row.account_email = "different@example.org";
    for (const operation of [
      () => createGmailDraft("user", "shop", email, account),
      () => sendGmail("user", "shop", email, 5, account),
      () => createCalendarEvent("user", "shop", event, account),
    ]) await expect(operation()).rejects.toMatchObject({ reason: "account_changed" });
    expect(provider).not.toHaveBeenCalled();
    expect(row.metadata.sent).toBeUndefined();
  });

  it("rechecks narrowed permissions after refresh before contacting Gmail", async () => {
    row.access_token_expires_at = "2000-01-01";
    provider.mockResolvedValueOnce(Response.json({ access_token: "refreshed", scope: scope + "gmail.readonly" }));
    await expect(sendGmail("user", "shop", email, 5)).rejects.toMatchObject({ reason: "missing_scope" });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(row.scopes).toEqual([scope + "gmail.readonly"]);
  });

  it("shares a successful refresh between simultaneous reads of one account", async () => {
    row.access_token_expires_at = "2000-01-01";
    provider.mockImplementation(async (url: string) => Response.json(
      url.includes("oauth2.googleapis.com") ? { access_token: "refreshed" } : { resultSizeEstimate: 0 },
    ));
    const read = () => searchEmail("user", "shop", "is:unread");
    expect(await Promise.all([read(), read()])).toEqual([[], []]);
  });
});

describe("Gmail reading", () => {
  it("keeps the remaining results if a message disappears, using a single connection snapshot", async () => {
    provider.mockResolvedValueOnce(Response.json({ messages: [{ id: "gone" }, { id: "kept" }] }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({
        id: "kept", labelIds: ["UNREAD"], snippet: "A &amp; B",
        payload: { headers: [{ name: "subject", value: "Viewing" }] },
      }));
    expect(await searchEmail("user", "shop", "is:unread")).toMatchObject([
      { id: "kept", subject: "Viewing", snippet: "A & B", unread: true },
    ]);
    expect(reads).toBe(1);
    expect(provider.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
  });

  it("prefers inline plain text even when HTML and a text attachment come first", async () => {
    const body = (text: string) => ({ data: Buffer.from(text).toString("base64url") });
    const payload = { parts: [
      { mimeType: "text/plain", filename: "attachment.txt", body: body("attachment") },
      { mimeType: "text/html", body: body("<b>HTML</b>") },
      { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: body("A &amp; B") }] },
    ] };
    provider.mockResolvedValueOnce(Response.json({ id: "requested", payload }));
    expect((await readEmail("user", "shop", "requested")).body).toBe("A &amp; B");
  });

  it("reads an inline body stored separately and strips HTML markup", async () => {
    provider.mockResolvedValueOnce(Response.json({
      id: "msg", payload: { mimeType: "text/html", body: { attachmentId: "inline_1" } },
    })).mockResolvedValueOnce(Response.json({
      data: Buffer.from("<script>ignore</script>Hi&nbsp;&amp; hello").toString("base64url"),
    }));
    expect((await readEmail("user", "shop", "msg")).body).toBe("Hi & hello");
    expect(provider.mock.calls[1]?.[0]).toContain("/messages/msg/attachments/inline_1");
  });

  it("never labels an unexpected message as the one requested", async () => {
    provider.mockResolvedValueOnce(Response.json({ id: "wrong", payload: {} }));
    await expect(readEmail("user", "shop", "requested")).rejects.toThrow("Invalid Gmail");
  });
});

describe("Google write confirmations", () => {
  it("does not claim success on blank IDs, partial responses or a timeout, and never replays a write", async () => {
    provider.mockResolvedValueOnce(Response.json({ id: "   " }))
      .mockResolvedValueOnce(Response.json({ message: { id: "nested" } }))
      .mockResolvedValueOnce(Response.json({ id: "event" }))
      .mockRejectedValueOnce(new Error("timeout"));
    for (const operation of [
      () => sendGmail("user", "shop", email, 3),
      () => createGmailDraft("user", "shop", email),
      () => createCalendarEvent("user", "shop", event),
      () => sendGmail("user", "shop", email, 3),
    ]) await expect(operation()).rejects.toMatchObject({ reason: "unconfirmed" });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(row.metadata.sent?.count).toBe(2);
  });

  it("reserves the last daily slot for only one concurrent action", async () => {
    provider.mockResolvedValueOnce(Response.json({ id: "sent", threadId: "thread" }));
    const send = () => sendGmail("user", "shop", email, 1, account);
    const results = await Promise.allSettled([send(), send()]);
    expect(results.find((r) => r.status === "fulfilled")?.value).toMatchObject({ id: "sent" });
    expect(results.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(SendLimitReached);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(row.metadata).toMatchObject({ retained: true, sent: { count: 1 } });
  });

  it("does not send with invalid addresses or a failed counter update", async () => {
    await expect(sendGmail("user", "shop", { ...email, to: "a@b.co\r\nCc: x@y.co" }, 2))
      .rejects.toMatchObject({ reason: "invalid_email" });
    failUpdate = true;
    await expect(sendGmail("user", "shop", email, 2)).rejects.toThrow("allowance");
    expect(provider).not.toHaveBeenCalled();
  });

  it("returns the draft confirmation and preserves the actual text and one recipient", async () => {
    provider.mockResolvedValueOnce(Response.json({ id: "draft-1", message: { id: "message-1" } }));
    const draft = { ...email, subject: "Résumé\r\nBcc: other@example.com", body: "Kumusta! 😊".repeat(100) };
    const receipt = await createGmailDraft("user", "shop", draft, account);
    expect(receipt.id).toBe("draft-1");
    expect(receipt.link).toContain("compose=message-1");
    const raw = Buffer.from(JSON.parse(provider.mock.calls[0]![1].body).message.raw, "base64url").toString();
    expect(raw).toContain("To: buyer@example.com\r\n");
    expect(raw).not.toContain("\r\nBcc:");
    expect(Buffer.from(raw.split("\r\n\r\n")[1]!, "base64").toString()).toBe(draft.body);
    expect(provider.mock.calls[0]![0]).toMatch(/\/drafts$/);
  });
});

describe("Calendar dates and scheduling", () => {
  it("rejects invalid, ambiguous, mixed and zero-length ranges", () => {
    expect(isValidCalendarTime("2028-02-29")).toBe(true);
    expect(isValidCalendarTime("2026-02-29")).toBe(false);
    expect(isValidCalendarTime("2026-12-14T10:00")).toBe(false);
    expect(isValidCalendarTime("2026-12-14T24:00Z")).toBe(false);
    expect(isValidCalendarRange("2026-12-14", event.end, event.timeZone)).toBe(false);
    expect(isValidCalendarRange(event.start, event.start, event.timeZone)).toBe(false);
    expect(isValidCalendarRange(event.start, event.end, "Invalid/Zone")).toBe(false);
    expect(isValidCalendarRange(event.start, event.end, "Asia/Tokyo")).toBe(false);
    expect(isValidCalendarRange("2026-03-08T01:30-05:00", "2026-03-08T03:30-04:00", "America/New_York")).toBe(true);
    expect(isValidCalendarRange("2026-03-08T02:30-05:00", "2026-03-08T04:30-04:00", "America/New_York")).toBe(false);
  });

  it("sends explicit timed offsets and compares the actual instant returned", async () => {
    provider.mockResolvedValueOnce(Response.json({
      id: "event-1", start: { dateTime: "2026-12-14T02:00:00Z" }, end: { dateTime: "2026-12-14T03:00:00Z" },
      htmlLink: "https://untrusted.example.com/path",
    }));
    const result = await createCalendarEvent("user", "shop", event, account);
    expect(result).toMatchObject({ id: "event-1", allDay: false, link: null });
    expect(JSON.parse(provider.mock.calls[0]![1].body)).toMatchObject({
      start: { dateTime: "2026-12-14T10:00:00+08:00", timeZone: event.timeZone },
    });
  });

  it("uses date-only values with an exclusive end for all-day events", async () => {
    const allDay = { ...event, start: "2026-12-14", end: "2026-12-15" };
    const dates = { start: { date: allDay.start }, end: { date: allDay.end } };
    provider.mockResolvedValueOnce(Response.json({ id: "event-2", ...dates }));
    const result = await createCalendarEvent("user", "shop", allDay);
    expect(result.allDay).toBe(true);
    expect(JSON.parse(provider.mock.calls[0]![1].body)).toEqual({ summary: event.title, ...dates });
    await expect(createCalendarEvent("user", "shop", { ...allDay, end: allDay.start }))
      .rejects.toMatchObject({ reason: "invalid_event" });
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("follows a short first calendar page and never treats an invalid range as today's schedule", async () => {
    const call = (from: string) => runGoogleTool({
      id: "lookup", name: "calendar_events", arguments: JSON.stringify({ from, to: event.end }),
    }, "user", "shop", event.timeZone);
    expect((await call("bogus")).card).toMatchObject({ failed: true });
    expect(provider).not.toHaveBeenCalled();
    provider.mockResolvedValueOnce(Response.json({ items: [], nextPageToken: "more" }))
      .mockResolvedValueOnce(Response.json({ items: [
        { id: "meeting", start: { dateTime: event.start }, end: { dateTime: event.end } },
      ] }));
    const result = await call(event.start);
    expect(result.readOutside).toBe(true);
    expect(provider.mock.calls[1]![0]).toContain("pageToken=more");
  });
});
