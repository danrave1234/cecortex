import { afterEach, expect, it, vi } from "vitest";
import { businessCommand } from "../src/lib/businessCommands";
import { boardAnswer, parseCard, deadline } from "../src/lib/boards";
import { adapter, compare } from "../src/lib/boardCalendar";
const card = parseCard({
  board: "Sales",
  owner: "Alex",
  priority: "High",
  status: "Doing",
  due: "2026-12-14",
  zone: "Asia/Manila",
});
const local = { title: "Review", due: card.due, zone: card.zone };
const remote = { ...local, id: "abc", etag: "v1" };
afterEach(() => vi.unstubAllGlobals());
it("opens free views, validates fields and keeps business status independent", () => {
  expect(businessCommand("/boards")).toBe("boards");
  expect(businessCommand("/calendar")).toBe("calendar");
  expect(() => parseCard({ ...card, due: "2026-02-29" })).toThrow();
  expect(() => parseCard({ ...card, status: "arbitrary" })).toThrow();
  expect(deadline(card, "2026-12-15")).toBe("Overdue");
  expect(deadline({ ...card, status: "Done" }, "2026-12-15")).toBe("Done");
  expect(
    boardAnswer("what tasks are overdue?", [{ ...card, title: "Review", id: "a", version: 1 }], "2026-12-15"),
  ).toContain("Review");
});
it("distinguishes edits, conflicts, identical changes and remote removal", () => {
  expect(compare(local, undefined, null)).toBe("create");
  expect(compare(local, local, null)).toBe("missing");
  expect(compare(local, local, remote)).toBe("equal");
  expect(compare({ ...local, title: "A" }, local, remote)).toBe("push");
  expect(compare(local, local, { ...remote, title: "B" })).toBe("pull");
  expect(compare({ ...local, title: "A" }, local, { ...remote, title: "B" })).toBe("conflict");
});
it.each(["google", "outlook"] as const)(
  "uses stable identity, date-only bounds and conditional edits for %s",
  async (provider) => {
    const body =
      provider === "google"
        ? { id: "abc", summary: "Review", etag: "v1", start: { date: local.due }, end: { date: "2026-12-15" } }
        : {
            id: "abc",
            subject: "Review",
            "@odata.etag": "v1",
            isAllDay: true,
            start: { dateTime: local.due + "T00:00:00" },
            end: { dateTime: "2026-12-15T00:00:00" },
          };
    const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json(body));
    vi.stubGlobal("fetch", send);
    const api = adapter(provider, "fixture", "mailbox", local.zone, "a".repeat(32));
    expect(await api.get("abc")).toEqual(remote);
    await api.write(local, null);
    await api.write(local, null);
    expect(send.mock.calls[1]![1].body).toEqual(send.mock.calls[2]![1].body);
    expect(String(send.mock.calls[1]![1].body)).toContain("2026-12-15");
    expect(String(send.mock.calls[1]![1].body)).toContain("a".repeat(32));
    await api.write(local, remote);
    expect(new Headers(send.mock.calls[3]![1].headers).get("If-Match")).toBe("v1");
    send.mockResolvedValueOnce(new Response(null, { status: 412 }));
    await expect(api.write(local, remote)).rejects.toThrow(/changed/);
    send.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(api.get("abc")).rejects.toThrow(/connect/i);
  },
);
