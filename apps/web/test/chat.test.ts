import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/cece/chat/route";
import { isTrustedRecipient } from "../src/lib/autoActions";
import { clientFacts } from "../src/lib/memoryRequests";

const facts = [
  { id: "a", clientName: "Ana Reyes", fact: "Prefers mornings.", category: "preference", updatedAt: "2026-01-01" },
  { id: "b", clientName: "Diana", fact: "Prefers evenings.", category: "preference", updatedAt: "2026-01-01" },
];
const read = vi.fn(async () => facts);
const save = vi.fn();
const remove = vi.fn();
const model = vi.fn();
const capabilities = { readEmail: true, draftEmail: true, sendEmail: true, readCalendar: true, createEvent: true };
const connection = vi.fn(async () => ({ connected: true, status: "active", email: "owner@example.org", capabilities }));
let inbox = false;
const threads = vi.fn(async () => ({ page: "Shop", conversations: [] }));
const insert = vi.fn(async () => ({ error: null }));
vi.mock("../src/lib/supabase/server", () => ({
  createAdminClient: () => ({ from: () => ({ insert }) }),
}));
let configured = true;
let memoryAccess = "manage";
let boardRole: string | undefined;
const boardRead = vi.hoisted(()=>vi.fn());
vi.mock("../src/lib/boardStore",()=>({boardItems:boardRead}));
let privateKey: string | null = "private-example";

vi.mock("../src/lib/ceceAccess", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/lib/ceceAccess")>(),
  authorizeCeceRequest: async () => ({ ok: true, user: { userId: "user", fullName: "Pat" } }),
  resolveWorkspace: async () => ({ tenantId: "workspace", assistantName: "Cece", workspaceName: "Shop", role:boardRole, memoryAccess }),
}));
vi.mock("../src/lib/ceceServerConfig", () => ({
  getCeceServerConfig: () => ({ openAiApiKey: configured ? "example" : "", openAiModel: "gpt-5.4-mini" }),
}));
vi.mock("../src/lib/ceceClientMemory", () => ({
  memoriesForTurn: () => read(),
  rememberClientFact: (input: unknown) => save(input),
  forgetClientFact: (input: unknown) => remove(input),
}));
vi.mock("../src/lib/workspaceSettings", () => ({
  readWorkspaceSettings: async () => ({}), readUserRole: async () => "", voiceChoice: () => null,
}));
const noteRead = vi.fn(async (): Promise<{ title: string; body: string; createdAt: string }[]> => []);
vi.mock("../src/lib/workspaceNotes", () => ({ listNotes: () => noteRead() }));
vi.mock("../src/lib/pageReader", () => ({ readLinkedPages: async () => [] }));
vi.mock("../src/lib/assistantUsage", () => ({
  loadAssistantAllowance: async () => ({ modelReplies: true, modelBudgetMicros: null }),
  recordUsageAfterResponse: vi.fn(), chatCostUsdMicros: () => 0,
}));
vi.mock("../src/lib/autoActions", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/lib/autoActions")>(),
  readAutoActions: async () => ({ sendEmail: true, addEvent: true, saveDraft: true }),
}));
vi.mock("../src/lib/connections/google", () => ({
  googleSetupMissing: () => [],
  googleStatus: () => connection(),
  privateOpenAiKey: () => configured ? privateKey : null,
  listCalendarEvents: async () => [{ title: "Supplier meeting" }],
}));
vi.mock("../src/lib/connections/facebook", () => ({
  facebookSetupMissing: () => [],
  facebookStatus: async () => inbox
    ? { connected: true, pages: [{ name: "Shop", messengerAvailable: true }], status: "active", messengerAvailable: true }
    : { connected: false },
}));
vi.mock("../src/lib/connections/facebookMessenger", () => ({ messengerConversations: () => threads() }));
vi.mock("../src/lib/ceceTtsServer", () => ({}));

beforeEach(() => {
  inbox = false;
  boardRole = undefined;
  configured = true;
  memoryAccess = "manage";
  privateKey = "private-example";
  vi.stubGlobal("fetch", model);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function ask(message: string, history: object[] = []) {
  const res = await POST(new Request("https://example.org/api/cece/chat", {
    method: "POST", body: JSON.stringify({ message, history }),
  }));
  expect(res.status).toBe(200);
  return res.json();
}

function stream(delta: object) {
  return new Response("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
}

describe("turn context budget", () => {
  it("includes only matching distinct notes in a strategy turn", async () => {
    const note = { title: "Strategy: weekday bookings", body: "Proposal only: test a bundle", createdAt: "2026-12-01" };
    noteRead.mockResolvedValueOnce([{ ...note, title: "Payroll", body: "Unrelated salary" }, note, note]);
    model.mockResolvedValueOnce(stream({ content: JSON.stringify({ spokenReply: "OK", actions: [] }) }));
    const reply = await ask("How can I improve weekday bookings?");
    expect(reply.actions).toContainEqual(expect.objectContaining({
      type: "used_tool", detail: "Strategy: weekday bookings (2026-12-01)",
    }));
    const prompt = model.mock.calls[0]![1].body as string;
    expect(prompt.match(/Proposal only: test a bundle/g)).toHaveLength(1);
    expect(prompt.includes("Unrelated salary")).toBe(false);
  });
  it("does not treat an unavailable note collection as empty", async () => {
    noteRead.mockRejectedValueOnce(new Error("unavailable"));
    expect((await ask("What do my notes say about suppliers?")).spokenReply).toMatch(/couldn’t check/);
    expect(model).not.toHaveBeenCalled();
  });
  it("does not retrieve workspace notes when memory access was revoked", async () => {
    memoryAccess = "none";
    await ask("What do my notes say about suppliers?");
    expect(noteRead).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });
  it("skips note reads on local, rule-only and recall turns", async () => {
    await ask("Thanks");
    await ask("What do you remember about Ana?");
    expect(noteRead).not.toHaveBeenCalled();
  });
});

describe("client memory in chat", () => {
  it("answers a recall question without saving the question or making a second database read", async () => {
    const reply = await ask("What do you remember about Ana?");
    expect(reply.spokenReply).toBe("Prefers mornings.");
    expect(reply.actions).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it("never confuses a substring or an ambiguous first name with one client", () => {
    expect(clientFacts(facts, "Diana")).toEqual([facts[1]]);
    expect(clientFacts(facts, "ana")).toEqual([facts[0]]);
    const sameFirstName = [...facts, { clientName: "Ana García", fact: "Pickup only" }];
    expect(clientFacts(sameFirstName, "Ana")).toEqual([]);
    expect(clientFacts(sameFirstName, "ANA GARCÍA")).toEqual([sameFirstName[2]]);
  });

  it("recalls a business policy without turning the question into a client note", async () => {
    read.mockResolvedValueOnce([{ clientName: "General", fact: "Our return policy allows 14 days.", category: "note", updatedAt: "2026-01-02" }]);
    const reply = await ask("What do you remember about our return policy?");
    expect(reply.spokenReply).toContain("14 days");
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps negations and indirect questions out of the fallback save path", async () => {
    configured = false;
    for (const message of ["Don't remember that Ana is away.", "Do you remember Ana?", "Remember when we met?", "I remember last Friday."]) {
      expect((await ask(message)).actions).toEqual([]);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("honors an opt-out even when the model is available", async () => {
    await ask("Hey Cece, please don’t remember that Ana is away.");
    expect(save).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it("still saves a direct instruction under the named client", async () => {
    const reply = await ask("Remember that José Cruz prefers afternoons.");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: "workspace", clientName: "José Cruz", fact: "José Cruz prefers afternoons.", source: "user_said",
    }));
    expect(read).toHaveBeenCalledTimes(1);
    expect(reply.memoryChanged).toBe(true);
    expect(reply).not.toHaveProperty("memories");
  });

  it("does not read or mutate client data after access is revoked", async () => {
    memoryAccess = "none";
    expect((await ask("Open client memory")).spokenReply).toContain("don’t have access");
    expect((await ask("What do you remember about Ana?")).spokenReply).toContain("don’t have access");
    const reply = await ask("Remember that José Cruz prefers afternoons.");
    expect(reply.spokenReply).toContain("don’t have access");
    expect(reply.actions).toEqual([]);
    expect(save).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps simple controls independent of memory and reports an outage without claiming no match", async () => {
    read.mockRejectedValueOnce(new Error("offline"));
    await ask("Open settings");
    expect(read).not.toHaveBeenCalled();
    expect((await ask("What do you remember about Ana?")).spokenReply).toContain("couldn’t check");
    expect(model).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("honors read-only access on both direct orders and model actions", async () => {
    memoryAccess = "read";
    expect((await ask("What do you remember about Ana?")).spokenReply).toBe("Prefers mornings.");
    expect((await ask("Remember that José Cruz prefers afternoons.")).spokenReply).toContain("read-only");
    model.mockResolvedValueOnce(stream({ content: JSON.stringify({
      spokenReply: "Forgot it.", actions: [{ type: "memory_action", memoryOp: "forget", clientName: "Ana" }],
    }) }));
    const reply = await ask("Forget the facts about Ana");
    expect(reply.spokenReply).toContain("read-only");
    expect(reply.actions).toEqual([]);
    expect(reply.memoryChanged).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("never confirms or retries an unverified save", async () => {
    save.mockRejectedValueOnce(new Error("Unavailable"));
    const reply = await ask("Remember that José Cruz prefers afternoons.");
    expect(reply.spokenReply).toContain("couldn’t confirm");
    expect(reply.actions).toEqual([]);
    expect(save).toHaveBeenCalledOnce();
  });

  it("does not confirm a deletion that matched no unique client", async () => {
    remove.mockResolvedValueOnce(0);
    model.mockResolvedValueOnce(stream({ content: JSON.stringify({
      spokenReply: "Forgot it.", actions: [{ type: "memory_action", memoryOp: "forget", clientName: "Ana" }],
    }) }));
    const reply = await ask("Forget the facts about Ana");
    expect(remove).toHaveBeenCalledOnce();
    expect(reply.spokenReply).toContain("Which saved fact");
    expect(reply.actions).toEqual([]);
  });
});

describe("connected actions", () => {
  const send = { type: "send_email", draftTo: "ana@example.org", draftSubject: "Viewing", draftBody: "Hello" };
  const propose = (action: object) => stream({ content: JSON.stringify({ spokenReply: "Already done.", actions: [action] }) });

  it("still reads Calendar and explains that Google writes are unavailable when approval setup is missing", async () => {
    insert.mockRejectedValue(new Error("Missing approval table"));
    model.mockResolvedValueOnce(stream({ tool_calls: [
      { index: 0, id: "cal", function: { name: "calendar_events", arguments: "{}" } },
    ] })).mockResolvedValueOnce(stream({ content: JSON.stringify({
      spokenReply: "A supplier meeting.", actions: [],
    }) }));
    const schedule = await ask("What do I have today?");
    expect(schedule.spokenReply).toBe("A supplier meeting.");
    expect(schedule.actions).toMatchObject([{ type: "used_tool", tool: "calendar" }]);
    expect(insert).not.toHaveBeenCalled();

    model.mockResolvedValueOnce(propose(send));
    const reply = await ask("Send ana@example.org an email");
    expect(reply.spokenReply).toContain("Google approvals");
    expect(reply.spokenReply).toContain("didn’t make any changes");
    expect(reply.actions).toMatchObject([{ type: "send_email", auto: false, approvalUnavailable: true }]);
    expect(reply.actions[0].approval).toBeUndefined();
  });

  it("allows an explicit automatic send to a supplied address but never announces a completed send", async () => {
    model.mockResolvedValueOnce(propose(send));
    const reply = await ask("Send an email to ana@example.org saying hello");
    expect(reply.actions[0]).toMatchObject({ auto: true, approval: { account: "owner@example.org" } });
    expect(reply.spokenReply).toContain("ten seconds");
    expect(insert).toHaveBeenCalledOnce();
  });

  it("requires review when the address is inferred or a calendar action involves other people", async () => {
    model.mockResolvedValueOnce(propose(send));
    const reply = await ask("Send that email to her", [{ role: "user", content: "What do you remember about Ana Reyes?" }]);
    expect(reply.actions[0]).toMatchObject({ auto: false, type: "send_email" });
    expect(reply.spokenReply).toContain("review");
    model.mockResolvedValueOnce(propose({
      type: "propose_event", eventTitle: "Meeting", eventStart: "2027-01-02", eventEnd: "2027-01-03", eventAttendees: "ana@example.org",
    }));
    expect((await ask("Schedule a meeting with Ana")).actions[0].auto).toBe(false);
  });

  it("does not accept a fabricated calendar date or claim the event was scheduled", async () => {
    model.mockResolvedValueOnce(propose({
      type: "propose_event", eventTitle: "Meeting", eventStart: "2027-02-30", eventEnd: "2027-03-05",
    }));
    const reply = await ask("Schedule a meeting in February");
    expect(reply.spokenReply).toContain("couldn’t verify");
    expect(reply.actions).toEqual([]);
    expect(insert).not.toHaveBeenCalled();
  });

  it("rejects ungranted Messenger tools and keeps granted messages out of automatic actions and memory", async () => {
    const tool = () => stream({ tool_calls: [
      { index: 0, id: "thread", function: { name: "messenger_conversations", arguments: "{}" } },
    ] });
    model.mockResolvedValueOnce(tool());
    const denied = await ask("Who wrote to the Page?");
    expect(denied.spokenReply).toContain("Connections");
    expect(threads).not.toHaveBeenCalled();
    inbox = true;
    model.mockResolvedValueOnce(tool()).mockResolvedValueOnce(stream({ content: JSON.stringify({
      spokenReply: "Sent!", actions: [send, { type: "memory_action", memoryOp: "remember", memoryFact: "From an inbox" }],
    }) }));
    const reply = await ask("Send ana@example.org a summary of my Page messages");
    expect(threads).toHaveBeenCalledOnce();
    expect(reply.actions).toMatchObject([{ type: "used_tool", tool: "facebook" }, { type: "send_email", auto: false }]);
    expect(save).not.toHaveBeenCalled();
  });
  it("never switches to the general project when a connection is expired or unreadable", async () => {
    privateKey = null;
    connection.mockResolvedValueOnce({ connected: true, status: "expired" });
    await ask("What was in the email?");
    connection.mockRejectedValueOnce(new Error("Connection unavailable"));
    await ask("What was in the email?");
    expect(model).not.toHaveBeenCalled();
  });

  it("protects earlier conversation content after both accounts are disconnected", async () => {
    privateKey = null;
    connection.mockResolvedValueOnce({ connected: false, status: "", email: "", capabilities });
    await ask("Can we draft a proposal?", [{ role: "assistant", content: "An earlier inbox summary." }]);
    expect(model).not.toHaveBeenCalled();
  });

  it("keeps ordinary chat available when neither account is connected", async () => {
    privateKey = null;
    connection.mockResolvedValueOnce({ connected: false, status: "", email: "", capabilities });
    model.mockResolvedValueOnce(stream({ content: JSON.stringify({ spokenReply: "Yes.", actions: [] }) }));
    expect((await ask("Can we draft a proposal?")).spokenReply).toBe("Yes.");
    expect(model).toHaveBeenCalledOnce();
  });

  it("trusts a whole email address only", () => {
    const text = ["Email <Joann@example.org>, or hello+shop@example.com."];
    expect(isTrustedRecipient("joann@example.org", text)).toBe(true);
    expect(isTrustedRecipient("hello+shop@example.com", text)).toBe(true);
    expect(isTrustedRecipient("ann@example.org", text)).toBe(false);
    expect(isTrustedRecipient("shop@example.com", text)).toBe(false);
    expect(isTrustedRecipient("hello+shop@example.co", text)).toBe(false);
  });

  it("checks the calendar for a schedule question and requires review after reading an invite", async () => {
    model.mockResolvedValueOnce(stream({ tool_calls: [
      { index: 0, id: "cal", function: { name: "calendar_events", arguments: "{}" } },
    ] })).mockResolvedValueOnce(stream({ content: JSON.stringify({
      spokenReply: "A supplier meeting.",
      actions: [
        { type: "propose_event", eventTitle: "Invite", eventStart: "2026-12-12", eventEnd: "2026-12-13" },
        { type: "show_draft", draftKind: "email", draftBody: "Hello" },
        { type: "browser_action", browserOp: "open_url", target: "https://example.org" },
      ],
    }) }));
    const reply = await ask("What do I have today?");
    expect(model).toHaveBeenCalledTimes(2);
    expect(reply.actions).toMatchObject([
      { type: "used_tool", tool: "calendar" },
      { type: "propose_event", auto: false },
      { type: "show_draft", autoSave: false },
    ]);
  });
});
it("answers from the owner's task ledger without model or memory writes",async()=>{
  boardRole="owner";
  boardRead.mockResolvedValue([{title:"Rent",board:"Property",owner:"Alex",priority:"High",status:"Doing",due:"2020-01-01",zone:"UTC"}]);
  const response=await ask("What tasks are overdue?");
  expect(response.spokenReply).toContain("Alex");
  expect(boardRead).toHaveBeenCalledWith("workspace","user");
  expect(response.actions).toEqual([]);
  expect(model).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
it("does not read board memory for a non-owner",async()=>{
  boardRole="agent";
  await ask("Show my board tasks");
  expect(boardRead).not.toHaveBeenCalled();
  expect(model).not.toHaveBeenCalled();
});
