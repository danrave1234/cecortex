import { afterEach, describe, expect, it, vi } from "vitest";
import { cardForAction, eventWhen } from "../src/components/ActionCards";
import { submitGoogleCard, type GoogleCard } from "../src/lib/googleCard";

const approval = { id: "07c16d49-ad85-4e19-b780-026ad331b6f5", account: "user@example.org" };
const send = cardForAction({ type: "send_email", to: "client@example.org", subject: "Meeting", body: "Hello", approval }) as GoogleCard;

afterEach(() => vi.unstubAllGlobals());

describe("Google approval cards", () => {
  it("keeps write fields out of reach of older servers in every mode, including Undo and status checks", async () => {
    const mail = { to: "client@example.org", subject: "Meeting", body: "Hello" };
    const meeting = { title: "Conference", start: "2026-12-11", end: "2026-12-14", timeZone: "Asia/Manila" };
    const draft = cardForAction({ type: "show_draft", kind: "email", ...mail, approval });
    const event = cardForAction({ type: "propose_event", ...meeting, approval });
    if (draft?.kind !== "draft" || event?.kind !== "event") throw new Error("Expected Google cards");
    const fetcher = vi.fn().mockImplementation(async () => Response.json({}, { status: 400 }));
    vi.stubGlobal("fetch", fetcher);
    for (const card of [send, draft, event]) {
      for (const mode of ["manual", "automatic", "check", "cancel_auto"] as const) {
        await submitGoogleCard(card, "shop", mode);
        const [url, init] = fetcher.mock.calls.at(-1)!;
        expect(url).toBe("/api/connections/google/" + card.kind);
        expect(JSON.parse(init.body)).toEqual({
          tenantId: "shop", approvalId: approval.id, account: approval.account, mode,
          proposal: card.kind === "event" ? meeting : mail,
        });
      }
    }
    expect(fetcher).toHaveBeenCalledTimes(12);
  });

  it("requires a receipt even on HTTP success and only checks the status after losing a response", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ sent: { id: "message-id" } }));
    vi.stubGlobal("fetch", fetcher);
    expect((await submitGoogleCard(send, "shop", "manual")).state).toBe("check");
    expect((await submitGoogleCard(send, "shop", "check")).state).toBe("check");
    expect((await submitGoogleCard(send, "shop", "check")).state).toBe("saved");
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(init.body).mode)).toEqual(["manual", "check", "check"]);
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({
      tenantId: "shop", account: approval.account, approvalId: approval.id, proposal: { to: "client@example.org" },
    });
  });
  it("does not allow a second send after Google may already have acted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unconfirmed" }, { status: 502 })));
    expect(await submitGoogleCard(send, "shop", "automatic")).toMatchObject({ state: "failed", error: expect.stringContaining("Check Gmail") });
  });
  it("distinguishes an unavailable approval from an unknown outcome for an earlier request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "approval_unavailable" }, { status: 503 })));
    for (const mode of ["manual", "automatic"] as const) {
      expect(await submitGoogleCard(send, "shop", mode)).toMatchObject({
        state: "failed", error: expect.stringContaining("didn’t make any changes in Google"),
      });
    }
    for (const mode of ["check", "cancel_auto"] as const) {
      expect((await submitGoogleCard(send, "shop", mode)).state).toBe("check");
    }
  });
  it("reverts to manual review after Undo or a revoked automatic setting", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ cancelled: true }))
      .mockResolvedValueOnce(Response.json({ error: "needs_review" }, { status: 409 }));
    vi.stubGlobal("fetch", fetcher);
    expect((await submitGoogleCard(send, "shop", "cancel_auto")).state).toBe("idle");
    expect((await submitGoogleCard(send, "shop", "automatic")).state).toBe("idle");
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).mode).toBe("cancel_auto");
  });
  it("shows the actual final day, overnight end and time zone for calendar review", () => {
    const event = cardForAction({
      type: "propose_event", title: "Conference", start: "2026-12-11", end: "2026-12-14", timeZone: "Asia/Manila", approval,
    });
    if (event?.kind !== "event") throw new Error("Expected a calendar card");
    expect(event.approval).toEqual(approval);
    expect(eventWhen(event)).toMatch(/11.+through.+13.+all day/);
    expect(eventWhen({ ...event, start: "2026-12-11T23:00:00+08:00", end: "2026-12-12T01:00:00+08:00" }))
      .toMatch(/11.+to.+12.+Asia\/Manila/);
  });
});
