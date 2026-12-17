import { CECE_RULES_VERSION, STANDING_SUBJECT } from "@cecortex/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/cece/chat/route";

/**
 * What makes Cece an assistant rather than a chat window: she reads the owner's numbers, sets
 * reminders, opens the right desk, remembers how she was asked to work, and keeps the cost of
 * a turn down. Each test drives the real route with the model's reply supplied.
 */

const model = vi.fn();
const standing = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []));
const snapshot = vi.hoisted(() => vi.fn());
const schedule = vi.hoisted(() => vi.fn());
const save = vi.fn();
let role = "owner";
let memoryAccess = "manage";
let recordsReady = true;
let privateKey: string | null = "private-example";
let facts: { id: string; clientName: string; fact: string; category: string; updatedAt: string }[] = [];
const connection = vi.fn(async () => ({ connected: false, status: "", email: "", capabilities: {} }));

vi.mock("../src/lib/supabase/server", () => ({ createAdminClient: () => null }));
vi.mock("../src/lib/ceceAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/ceceAccess")>()),
  authorizeCeceRequest: async () => ({ ok: true, user: { userId: "user", fullName: "Pat Cruz" } }),
  resolveWorkspace: async () => ({
    tenantId: "workspace",
    assistantName: "Cece",
    workspaceName: "Shop",
    role,
    memoryAccess,
  }),
}));
vi.mock("../src/lib/ceceServerConfig", () => ({
  getCeceServerConfig: () => ({ openAiApiKey: "example", openAiModel: "gpt-5.4-mini" }),
}));
vi.mock("../src/lib/ceceClientMemory", () => ({
  memoriesForTurn: async () => facts,
  rememberClientFact: (input: unknown) => save(input),
  forgetClientFact: vi.fn(),
}));
vi.mock("../src/lib/standingInstructions", () => ({ standingInstructions: standing }));
vi.mock("../src/lib/businessSnapshot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/businessSnapshot")>()),
  businessToolsReady: () => recordsReady,
  runBusinessTool: snapshot,
}));
vi.mock("../src/lib/chat/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/chat/schedules")>()),
  scheduleReview: schedule,
}));
vi.mock("../src/lib/boardStore", () => ({ boardItems: vi.fn() }));
vi.mock("../src/lib/reviewStore", () => ({ changeTask: vi.fn(), listTasks: vi.fn() }));
vi.mock("../src/lib/leadStore", () => ({ listLeads: vi.fn() }));
vi.mock("../src/lib/workspaceSettings", () => ({
  readWorkspaceSettings: async () => ({ businessProfile: "Corporate catering" }),
  readUserRole: async () => "Owner",
  voiceChoice: () => null,
}));
vi.mock("../src/lib/workspaceNotes", () => ({ listNotes: async () => [], createNote: vi.fn() }));
vi.mock("../src/lib/pageReader", () => ({ readLinkedPages: async () => [] }));
vi.mock("../src/lib/assistantUsage", () => ({
  loadAssistantAllowance: async () => ({ modelReplies: true, modelBudgetMicros: null }),
  recordUsageAfterResponse: vi.fn(),
  chatCostUsdMicros: () => 0,
}));
vi.mock("../src/lib/autoActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/autoActions")>()),
  readAutoActions: async () => ({ sendEmail: false, addEvent: false, saveDraft: false }),
}));
vi.mock("../src/lib/connections/google", () => ({
  googleSetupMissing: () => ["GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET"],
  googleStatus: () => connection(),
  privateOpenAiKey: () => privateKey,
}));
vi.mock("../src/lib/connections/facebook", () => ({
  facebookSetupMissing: () => [],
  facebookStatus: async () => ({ connected: false }),
}));
vi.mock("../src/lib/ceceTtsServer", () => ({}));

beforeEach(() => {
  role = "owner";
  memoryAccess = "manage";
  recordsReady = true;
  privateKey = "private-example";
  facts = [];
  vi.stubGlobal("fetch", model);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function ask(message: string, history: object[] = []) {
  const res = await POST(
    new Request("https://example.org/api/cece/chat", {
      method: "POST",
      body: JSON.stringify({ message, history, timeZone: "Asia/Manila" }),
    }),
  );
  expect(res.status).toBe(200);
  return res.json();
}
const stream = (delta: object) => new Response("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
const reply = (spokenReply: string, actions: object[] = []) =>
  stream({ content: JSON.stringify({ spokenReply, endConversation: false, actions }) });
const sent = (call = 0) => JSON.parse(model.mock.calls[call]![1].body as string);

describe("what a turn costs", () => {
  it("keeps the unchanged start of the request first, so the provider's cache can reuse it", async () => {
    model.mockResolvedValueOnce(reply("Yes."));
    const history = [
      { role: "user", content: "Earlier question" },
      { role: "assistant", content: "Earlier answer." },
    ];
    await ask("Can we plan the week?", history);
    const body = sent();
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "system",
      "user",
    ]);
    expect(body.messages[0].content).toMatch(/^RULES, version /);
    expect(body.messages[0].content).not.toMatch(/Now: /);
    expect(body.messages[3].content).toMatch(/Now: /);
    expect(body.prompt_cache_key).toBe(`cece-rules-${CECE_RULES_VERSION}`);
  });

  it("asks for each action with only its own fields", async () => {
    model.mockResolvedValueOnce(reply("Yes."));
    await ask("Can we plan the week?");
    const shapes = sent().response_format.json_schema.schema.properties.actions.items.anyOf as {
      required: string[];
      properties: { type: { enum: string[] } };
    }[];
    const fields = Object.fromEntries(shapes.map((shape) => [shape.properties.type.enum[0], shape.required]));
    expect(fields.cancel_pending).toEqual(["type"]);
    expect(fields.save_note).toEqual(["type", "noteTitle", "noteBody"]);
    expect(fields.schedule_review).toEqual(["type", "taskTitle", "taskStart", "taskRepeat", "taskBriefing"]);
    // Strict mode: every property an action has is required, and none belongs to another action.
    for (const shape of shapes) expect(Object.keys(shape.properties).sort()).toEqual([...shape.required].sort());
  });
});

describe("how she was asked to work", () => {
  it("carries standing instructions in the cached start and not again as memory", async () => {
    standing.mockResolvedValueOnce(["Sign emails as Pat from Shop."]);
    facts = [
      {
        id: "1",
        clientName: STANDING_SUBJECT,
        fact: "Sign emails as Pat from Shop.",
        category: "preference",
        updatedAt: "2026-12-01",
      },
    ];
    model.mockResolvedValueOnce(reply("Certainly."));
    await ask("Write an email to a supplier about emails and signing");
    const body = sent();
    expect(body.messages[0].content).toContain("<preferences>\n- Sign emails as Pat from Shop.\n</preferences>");
    expect(body.messages[1].content).toContain("<memory>\nnothing selected for this message\n</memory>");
    expect(standing).toHaveBeenCalledWith("workspace");
  });

  it("still answers when they cannot be read, and skips the read on a turn the rules answer", async () => {
    standing.mockRejectedValueOnce(new Error("Memory unavailable"));
    model.mockResolvedValueOnce(reply("Certainly."));
    expect((await ask("Write an email to a supplier")).spokenReply).toBe("Certainly.");
    await ask("Thanks");
    expect(standing).toHaveBeenCalledTimes(1);
  });
});

describe("the owner's numbers", () => {
  const callTool = () =>
    stream({ tool_calls: [{ index: 0, id: "snap", function: { name: "business_snapshot", arguments: "{}" } }] });
  const card = { type: "used_tool", tool: "other", label: "Checked your business records", detail: "4 open leads" };

  it("reads them for the owner, opens the desk, and saves nothing on a label's say-so", async () => {
    snapshot.mockResolvedValueOnce({ content: JSON.stringify({ leads: { open: 4 } }), card, readOutside: true });
    model.mockResolvedValueOnce(callTool()).mockResolvedValueOnce(
      reply("Two follow-ups are overdue. I have opened Today.", [
        { type: "set_drawer", drawer: "today" },
        { type: "memory_action", memoryOp: "remember", clientName: "General", memoryFact: "From a label" },
      ]),
    );
    const turn = await ask("What needs my attention today?");
    expect(sent().tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual([
      "business_snapshot",
    ]);
    expect(snapshot).toHaveBeenCalledWith(expect.objectContaining({ name: "business_snapshot" }), {
      userId: "user",
      tenantId: "workspace",
      timeZone: "Asia/Manila",
      businessProfile: "Corporate catering",
    });
    expect(sent(1).messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "snap" });
    expect(turn.actions).toMatchObject([card, { type: "set_drawer", drawer: "today" }]);
    expect(save).not.toHaveBeenCalled();
  });

  it("reads them once in a turn however often she asks, and shows one card", async () => {
    snapshot.mockResolvedValue({ content: JSON.stringify({ leads: { open: 4 } }), card, readOutside: false });
    model
      .mockResolvedValueOnce(callTool())
      .mockResolvedValueOnce(callTool())
      .mockResolvedValueOnce(reply("Four leads are open."));
    const turn = await ask("How is the pipeline?");
    expect(snapshot).toHaveBeenCalledTimes(1);
    expect(turn.actions).toEqual([card]);
    expect(sent(2).messages.at(-1).content).toMatch(/Already read this turn/);
  });

  it.each([
    [
      "a member who is not the owner",
      () => {
        role = "agent";
      },
    ],
    [
      "an owner without memory management",
      () => {
        memoryAccess = "read";
      },
    ],
    [
      "a server that cannot open the sealed records",
      () => {
        recordsReady = false;
      },
    ],
  ])("is not offered to %s", async (_who, arrange) => {
    arrange();
    model.mockResolvedValueOnce(reply("Open Today for that."));
    await ask("What needs my attention today?");
    expect(sent().tools).toBeUndefined();
    expect(snapshot).not.toHaveBeenCalled();
  });

  it("does not open the owner's desks for anyone else, and tells her so", async () => {
    role = "agent";
    model.mockResolvedValueOnce(
      reply("Here are the leads.", [
        { type: "set_drawer", drawer: "leads" },
        { type: "set_drawer", drawer: "notes" },
      ]),
    );
    const turn = await ask("Show me the leads and my notes");
    expect(turn.actions).toEqual([{ type: "set_drawer", drawer: "notes" }]);
    expect(sent().messages[0].content).toMatch(/This user is not the owner/);
  });
});

describe("reminders and recurring reviews", () => {
  const request = {
    type: "schedule_review",
    taskTitle: "Review overdue deposits",
    taskStart: "2026-12-21T09:00",
    taskRepeat: "weekly",
    taskBriefing: true,
  };
  const done = {
    ok: true,
    card: { type: "used_tool", tool: "other", label: "Scheduled a review", detail: "Review overdue deposits" },
  };

  it("sets one for the owner and lets her own words stand", async () => {
    schedule.mockResolvedValueOnce(done);
    model.mockResolvedValueOnce(reply("Set for Mondays at nine.", [request]));
    const turn = await ask("Remind me every Monday at nine to review overdue deposits");
    // The model marked it a briefing, but the user never asked for one.
    expect(schedule).toHaveBeenCalledWith(
      "workspace",
      { title: "Review overdue deposits", start: "2026-12-21T09:00", repeat: "weekly", briefing: false },
      "Asia/Manila",
    );
    expect(turn.spokenReply).toBe("Set for Mondays at nine.");
    expect(turn.actions).toEqual([done.card]);
  });

  it("schedules a briefing only when the user asked for one", async () => {
    schedule.mockResolvedValueOnce(done);
    model.mockResolvedValueOnce(reply("Set.", [request]));
    await ask("Brief me on follow-ups every Monday at nine");
    expect(schedule.mock.calls[0]![1]).toMatchObject({ briefing: true });
  });

  it("says what went wrong instead of confirming", async () => {
    schedule.mockResolvedValueOnce({
      ok: false,
      spokenReply: "That time has passed. Give me a later one.",
      card: { type: "used_tool", tool: "other", label: "Not scheduled", detail: "Choose a future time.", failed: true },
    });
    model.mockResolvedValueOnce(reply("Set for yesterday.", [{ ...request, taskRepeat: "once" }]));
    const turn = await ask("Remind me yesterday at nine");
    expect(turn.spokenReply).toBe("That time has passed. Give me a later one.");
    expect(turn.actions).toMatchObject([{ label: "Not scheduled", failed: true }]);
  });

  it("refuses for anyone but the owner, and for a request with no usable time", async () => {
    role = "agent";
    model.mockResolvedValueOnce(reply("Set.", [request]));
    expect((await ask("Remind me every Monday")).spokenReply).toBe("Only the workspace owner can schedule reviews.");
    role = "owner";
    model.mockResolvedValueOnce(reply("Set.", [{ ...request, taskStart: "next Monday" }]));
    expect((await ask("Remind me every Monday")).spokenReply).toMatch(/Tell me the day and time/);
    expect(schedule).not.toHaveBeenCalled();
  });

  it("schedules nothing in a turn that read outside text", async () => {
    snapshot.mockResolvedValueOnce({ content: "{}", card: done.card, readOutside: true });
    model
      .mockResolvedValueOnce(
        stream({ tool_calls: [{ index: 0, id: "snap", function: { name: "business_snapshot", arguments: "{}" } }] }),
      )
      .mockResolvedValueOnce(reply("Set.", [request]));
    const turn = await ask("How is the pipeline?");
    expect(schedule).not.toHaveBeenCalled();
    expect(turn.spokenReply).toMatch(/didn't schedule/);
  });
});

describe("what she says about her own work", () => {
  const draft = { type: "show_draft", draftKind: "email", draftSubject: "Deposit", draftBody: "Hello" };

  it("keeps her own words about a draft unless they claim it went somewhere", async () => {
    model.mockResolvedValueOnce(reply("The reminder is beside you, and I noted the tasting.", [draft]));
    expect((await ask("Draft a deposit reminder")).spokenReply).toBe(
      "The reminder is beside you, and I noted the tasting.",
    );
    model.mockResolvedValueOnce(reply("I have sent the reminder.", [draft]));
    expect((await ask("Draft a deposit reminder")).spokenReply).toBe("Your draft is ready to review.");
  });

  it("says the connection dropped when the model does not answer, and still obeys a rule it can", async () => {
    model.mockRejectedValueOnce(new TypeError("fetch failed"));
    const turn = await ask("How can I get more repeat bookings this quarter?");
    expect(turn.spokenReply).toBe("I lost the connection for a moment. Please say that again.");
    expect(turn.provider).toBe("local-fallback");
    model.mockResolvedValueOnce(new Response("upstream error", { status: 500 }));
    const rule = await ask("Could you switch to dark mode and also tell me how to grow bookings?");
    expect(rule.actions).toEqual([{ type: "switch_theme", theme: "evening" }]);
  });

  it("names the missing private key instead of pretending not to have heard", async () => {
    privateKey = null;
    const turn = await ask("Make it shorter", [{ role: "assistant", content: "Your draft is ready." }]);
    expect(turn.spokenReply).toMatch(/private AI key/);
    expect(turn.provider).toBe("local-fallback");
    expect(model).not.toHaveBeenCalled();
  });
});
