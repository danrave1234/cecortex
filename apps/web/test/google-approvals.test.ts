import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as send } from "../src/app/api/connections/google/send/route";
import { POST as draft } from "../src/app/api/connections/google/draft/route";
import { POST as event } from "../src/app/api/connections/google/event/route";
import { prepareGoogleActions } from "../src/lib/connections/googleApprovals";
import { cardForAction } from "../src/components/ActionCards";
import type { CeceClientAction } from "../src/lib/ceceActions";

const owner = "user-a";
const workspace = "shop-a";
const account = "owner@example.test";
const email = { to: "client@example.test", subject: "Pickup", body: "Ready at noon." };
const meeting = {
  title: "Pickup", start: "2027-01-02", end: "2027-01-03", timeZone: "Asia/Manila",
  attendees: [email.to], location: "Shop", description: "Confirm pickup.",
};
const actions = {
  send: { type: "send_email", ...email, auto: true },
  draft: { type: "show_draft", kind: "email", ...email, autoSave: true },
  event: { type: "propose_event", ...meeting, auto: true },
} satisfies Record<string, CeceClientAction>;
const handlers = { send, draft, event };
const provider = { send: vi.fn(), draft: vi.fn(), event: vi.fn() };
type Kind = keyof typeof handlers;
type Fields = Record<string, unknown>;
const rows: Fields[] = [];
let user: string;
let revoked: boolean;
let unavailable: "offline" | "table" | "rpc" | null;

vi.mock("../src/lib/ceceAccess", () => ({
  authorizeCeceRequest: async () => ({ ok: true, user: { userId: user } }),
  resolveWorkspace: async (tenantId: string) => ({ tenantId }),
}));
vi.mock("../src/lib/connections/google", () => ({
  sendGmail: (...args: unknown[]) => provider.send(...args),
  createGmailDraft: (...args: unknown[]) => provider.draft(...args),
  createCalendarEvent: (...args: unknown[]) => provider.event(...args),
  SendLimitReached: class extends Error {},
}));
vi.mock("../src/lib/supabase/server", () => ({ createAdminClient: () => db }));

function find(filters: Fields) {
  return rows.find((row) => Object.entries(filters).every(([field, value]) => row[field] === value));
}

// Simulate the approval ledger's atomic claim. SQL policy and timing are tested separately.
const db = {
  from(table: string) {
    expect(table).toBe("google_action_approvals");
    if (unavailable === "offline") throw new Error("offline");
    let patch: Fields | undefined;
    let selected: Fields | undefined;
    const query = {
      insert(entries: Fields[]) {
        if (unavailable === "table") return { error: { code: "PGRST205", message: "Missing approval table" } };
        rows.push(...entries.map((entry) => ({ ...entry, state: "pending" })));
        return { error: null };
      },
      update(value: Fields) { patch = value; return query; },
      select() { return query; },
      match(filters: Fields) { selected = find(filters); return query; },
      eq(field: string, value: unknown) {
        if (selected?.[field] !== value) selected = undefined;
        if (selected && patch) Object.assign(selected, patch);
        return query;
      },
      maybeSingle() { return { data: selected ?? null, error: null }; },
    };
    return query;
  },
  rpc(name: string, args: Fields) {
    expect(name).toBe("claim_google_action");
    if (unavailable === "offline") throw new Error("offline");
    if (unavailable === "rpc") return { error: { code: "PGRST202", message: "Missing approval function" } };
    const row = find({
      id: args.p_id, user_id: args.p_user_id, tenant_id: args.p_tenant_id,
      kind: args.p_kind, fingerprint: args.p_fingerprint,
    });
    if (!row) return { data: "invalid_approval" };
    if (row.state !== "pending") return { data: row.state };
    if (args.p_automatic && (!row.allow_auto || revoked)) return { data: "needs_review" };
    row.state = "processing";
    return { data: "claimed" };
  },
};

beforeEach(() => {
  user = owner;
  rows.length = 0;
  revoked = false;
  unavailable = null;
  vi.resetAllMocks();
  for (const fn of Object.values(provider)) fn.mockResolvedValue({ id: "receipt", link: null });
});

async function proposal(kind: Kind) {
  const [action] = await prepareGoogleActions([actions[kind]], owner, workspace, account);
  if (!action || !("approval" in action) || !action.approval) throw new Error("No approval issued");
  return {
    tenantId: workspace, approvalId: action.approval.id, account: action.approval.account,
    mode: "manual", proposal: kind === "event" ? meeting : email,
  };
}

function post(kind: Kind, body: Fields) {
  return handlers[kind](new Request("https://app.example.test/api/connections/google/" + kind, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
}

describe("Google action approval", () => {
  for (const kind of ["send", "draft", "event"] as const) {
    it(kind + " rejects legacy and mixed request formats before changing approval state", async () => {
      const { proposal: content, ...envelope } = await proposal(kind);
      const flat = { tenantId: workspace, ...content };
      for (const request of [flat, { ...envelope, ...content }, { ...envelope, ...content, proposal: content }]) {
        expect((await post(kind, request)).status).toBe(400);
      }
      expect(rows[0]?.state).toBe("pending");
      expect(provider[kind]).not.toHaveBeenCalled();
    });

    it(kind + " returns one provider receipt on approval, replay and status check", async () => {
      const body = await proposal(kind);
      expect((await post(kind, { ...body, mode: "check" })).status).toBe(409);
      expect(provider[kind]).not.toHaveBeenCalled();
      const receipt = { [kind === "send" ? "sent" : kind]: { id: "receipt", link: null } };
      for (const mode of ["automatic", "manual", "check"]) {
        const response = await post(kind, { ...body, mode });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual(receipt);
      }
      expect(provider[kind]).toHaveBeenCalledOnce();
      const args = provider[kind].mock.calls[0]!;
      expect(args.slice(0, 2)).toEqual([owner, workspace]);
      expect(args[2]).toEqual({ kind, ...(kind === "event" ? meeting : email) });
      expect(args.at(-1)).toBe(account);
      expect(rows[0]?.state).toBe("confirmed");
    });
  }

  it("binds the approval to the user, workspace, account, operation and exact contents", async () => {
    const body = await proposal("send");
    user = "user-b";
    expect((await post("send", body)).status).toBe(409);
    user = owner;
    for (const changed of [{ tenantId: "shop-b" }, { account: "other@example.test" }]) {
      expect((await post("send", { ...body, ...changed })).status).toBe(409);
    }
    for (const changed of [{ to: "other@example.test" }, { body: "Different" }, { subject: "Different" }]) {
      expect((await post("send", { ...body, proposal: { ...email, ...changed } })).status).toBe(409);
    }
    expect((await post("draft", body)).status).toBe(409);
    const invite = await proposal("event");
    expect((await post("event", { ...invite, proposal: { ...meeting, attendees: [] } })).status).toBe(409);
    for (const fn of Object.values(provider)) expect(fn).not.toHaveBeenCalled();
    expect(rows.every((row) => row.state === "pending")).toBe(true);
  });

  it("deduplicates proposals and stores no mail contents or recipient", async () => {
    const proposals = await prepareGoogleActions([actions.send, actions.send], owner, workspace, account);
    expect(proposals).toHaveLength(1);
    expect(rows).toHaveLength(1);
    for (const text of [account, email.to, email.body, email.subject]) expect(JSON.stringify(rows)).not.toContain(text);
  });

  it("revocation and Undo both require manual review", async () => {
    const body = await proposal("send");
    revoked = true;
    expect(await (await post("send", { ...body, mode: "automatic" })).json()).toEqual({ error: "needs_review" });
    revoked = false;
    expect(await (await post("send", { ...body, mode: "cancel_auto" })).json()).toEqual({ cancelled: true });
    expect(await (await post("send", { ...body, mode: "automatic" })).json()).toEqual({ error: "needs_review" });
    expect(provider.send).not.toHaveBeenCalled();
    expect((await post("send", body)).status).toBe(200);
    expect(provider.send).toHaveBeenCalledOnce();
  });

  it("does not repeat a write when confirmation was lost or the provider returned no id", async () => {
    provider.draft.mockResolvedValueOnce({ id: " " });
    provider.event.mockRejectedValueOnce(new Error("timeout"));
    for (const kind of ["draft", "event"] as const) {
      const body = await proposal(kind);
      const result = await post(kind, body);
      expect(result.status).toBe(502);
      expect(await result.json()).toEqual({ error: "unconfirmed" });
      for (const mode of ["check", "manual"]) {
        expect(await (await post(kind, { ...body, mode })).json()).toEqual({ error: "unconfirmed" });
      }
      expect(provider[kind]).toHaveBeenCalledOnce();
    }
  });

  it("never executes an in-flight, failed, expired or unrecognized claim", async () => {
    const body = await proposal("send");
    for (const state of ["processing", "failed", "expired_approval", "unknown"]) {
      rows[0]!.state = state;
      expect((await post("send", body)).status).toBe(409);
      expect((await post("send", { ...body, mode: "check" })).ok).toBe(false);
    }
    expect(provider.send).not.toHaveBeenCalled();
  });

  it.each(["table", "offline"] as const)("shows copyable cards and preserves read results when approval preparation fails (%s)", async (failure) => {
    unavailable = failure;
    const read = { type: "used_tool", tool: "calendar", label: "Checked your schedule" } as const;
    const proposed = await prepareGoogleActions([...Object.values(actions), read], owner, workspace, account);
    expect(proposed).toEqual([
      { ...actions.send, auto: false, approval: undefined, approvalUnavailable: true },
      { ...actions.draft, autoSave: false, approval: undefined, approvalUnavailable: true },
      { ...actions.event, auto: false, approval: undefined, approvalUnavailable: true },
      read,
    ]);
    for (const action of proposed.slice(0, 3)) {
      const card = cardForAction(action);
      expect(card).toMatchObject({
        [card?.kind === "event" ? "calendar" : "gmail"]: { state: "failed", error: expect.stringContaining("approvals") },
      });
    }
    expect(rows).toHaveLength(0);
  });

  it("keeps access advice separate from an approval outage", async () => {
    unavailable = "table";
    const [result] = await prepareGoogleActions([actions.send], owner, workspace, null);
    expect(result).toEqual({ ...actions.send, auto: false, approval: undefined });
  });

  it.each(["rpc", "offline"] as const)("blocks explicit and automated writes when the claim fails (%s)", async (failure) => {
    for (const kind of ["send", "draft", "event"] as const) {
      const body = await proposal(kind);
      unavailable = failure;
      for (const mode of ["manual", "automatic"]) {
        const response = await post(kind, { ...body, mode });
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ error: "approval_unavailable" });
      }
      expect(provider[kind]).not.toHaveBeenCalled();
      unavailable = null;
    }
    expect(rows.every((row) => row.state === "pending")).toBe(true);
  });

  it("does not report a failed receipt or Undo as proof that no action ran", async () => {
    const body = await proposal("send");
    provider.send.mockImplementationOnce(async () => {
      unavailable = "offline";
      return { id: "sent" };
    });
    expect(await (await post("send", body)).json()).toEqual({ error: "unconfirmed" });
    for (const mode of ["check", "cancel_auto"]) {
      expect(await (await post("send", { ...body, mode })).json()).toEqual({ error: "check_status" });
    }
    expect(provider.send).toHaveBeenCalledOnce();
  });
});
