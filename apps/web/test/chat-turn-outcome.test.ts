import { describe, expect, it } from "vitest";
import { GOOGLE_APPROVAL_UNAVAILABLE, type CeceClientAction } from "../src/lib/ceceActions";
import { answerWithoutModel, WITHOUT_MODEL } from "../src/lib/chat/localAnswers";
import { parseModelReply } from "../src/lib/chat/replySchema";
import { permitModelActions, settleSpokenReply, type SpokenFacts } from "../src/lib/chat/turnOutcome";
import { localDay, localMinute, localNow } from "../src/lib/localTime";
import { OWNER_DESKS, ownsDesks } from "../src/lib/ownerDesks";

/**
 * The decisions of a turn, each tested where it is made. If one of these changes, what Cece
 * does or says changes for everyone, so each rule has a case that fails when it is loosened.
 */

const approval = { id: "a", account: "owner@example.org" };
const email: CeceClientAction = { type: "send_email", to: "ana@example.org", subject: "Hi", body: "Hello", approval };
const event: CeceClientAction = {
  type: "propose_event",
  title: "Call",
  start: "2027-01-02",
  end: "2027-01-03",
  timeZone: "UTC",
  approval,
};
const draft: CeceClientAction = { type: "show_draft", kind: "email", subject: "Hi", body: "Hello" };
const facts = (over: Partial<SpokenFacts> = {}): SpokenFacts => ({
  own: "Her own words.",
  prepared: [],
  askedToWrite: false,
  saveRefused: false,
  ...over,
});

describe("what she finally says", () => {
  it("keeps her own words when nothing went wrong and nothing is waiting", () => {
    expect(settleSpokenReply(facts())).toBe("Her own words.");
    expect(settleSpokenReply(facts({ prepared: [draft] }))).toBe("Her own words.");
  });

  it("speaks for the approval system about an email or event, never the model", () => {
    expect(settleSpokenReply(facts({ prepared: [email] }))).toBe("The email is ready for you to review and send.");
    expect(settleSpokenReply(facts({ prepared: [{ ...email, auto: true }] }))).toMatch(/Sending in ten seconds/);
    expect(settleSpokenReply(facts({ prepared: [event] }))).toBe("Review the event before adding it to your calendar.");
    expect(settleSpokenReply(facts({ prepared: [{ ...event, auto: true }] }))).toMatch(/Adding this in ten seconds/);
    expect(settleSpokenReply(facts({ prepared: [email, event] }))).toMatch(/review each action/);
    expect(settleSpokenReply(facts({ prepared: [{ ...email, approval: undefined }] }))).toMatch(
      /couldn’t enable that action/,
    );
    expect(settleSpokenReply(facts({ prepared: [{ ...email, approvalUnavailable: true }] }))).toBe(
      GOOGLE_APPROVAL_UNAVAILABLE,
    );
  });

  it("says a write failed its checks instead of letting her claim it", () => {
    expect(settleSpokenReply(facts({ own: "Sent!", askedToWrite: true }))).toMatch(/couldn’t verify the details/);
  });

  it("replaces a draft line only when it says the email went somewhere", () => {
    expect(settleSpokenReply(facts({ own: "I have sent it.", prepared: [draft] }))).toBe(
      "Your draft is ready to review.",
    );
    expect(settleSpokenReply(facts({ own: "It is in your Gmail.", prepared: [draft] }))).toBe(
      "Your draft is ready to review.",
    );
    expect(settleSpokenReply(facts({ own: "The reminder is beside you.", prepared: [draft] }))).toBe(
      "The reminder is beside you.",
    );
  });

  // Each reason outranks every reason after it, so the user hears the one that matters most.
  it("lets the most important reason win, in one fixed order", () => {
    const ranked: Array<[Partial<SpokenFacts>, RegExp]> = [
      [{ memoryProblem: "Memory was not changed." }, /Memory was not changed/],
      [{ scheduleProblem: "That time has passed." }, /That time has passed/],
      [{ prepared: [{ ...email, approvalUnavailable: true }] }, /Google approvals/],
      [{ askedToWrite: true }, /couldn’t verify/],
      [{ saveRefused: true }, /didn’t change your notes or memory/],
    ];
    ranked.forEach(([winner, said], i) => {
      const lower = ranked.slice(i + 1).reduce<Partial<SpokenFacts>>((all, [fact]) => ({ ...fact, ...all }), winner);
      expect(settleSpokenReply(facts(lower))).toMatch(said);
    });
  });
});

describe("which of the model's actions may go on", () => {
  const remember: CeceClientAction = {
    type: "memory_action",
    operation: "remember",
    clientName: "Ana",
    fact: "Prefers mornings",
  };
  const openMemory: CeceClientAction = { type: "memory_action", operation: "open_drawer" };
  const note: CeceClientAction = { type: "save_note", title: "Idea", body: "Text" };
  const open: CeceClientAction = { type: "browser_action", operation: "open_url", target: "https://example.org" };
  const fullscreen: CeceClientAction = { type: "browser_action", operation: "fullscreen" };
  const all = [remember, openMemory, note, open, fullscreen, draft, email];
  const calm = { readOutside: false, review: false, ownerDesk: true };

  it("lets everything through in a turn that read nothing from outside", () => {
    expect(permitModelActions(all, calm)).toEqual({ actions: all, saveRefused: false });
  });

  it("saves nothing and opens nothing on the say-so of outside text, but still drafts and proposes", () => {
    const outcome = permitModelActions(all, { readOutside: true, review: true, ownerDesk: true });
    expect(outcome.actions).toEqual([openMemory, fullscreen, draft, email]);
    expect(outcome.saveRefused).toBe(true);
  });

  it("holds back a fact about a client named only by a pronoun, and nothing else", () => {
    const outcome = permitModelActions(all, { readOutside: false, review: true, ownerDesk: true });
    expect(outcome.actions).toEqual([openMemory, note, open, fullscreen, draft, email]);
    expect(outcome.saveRefused).toBe(true);
  });

  it("opens the owner's desks for the owner only", () => {
    const desks: CeceClientAction[] = [...OWNER_DESKS, "notes" as const, "reports" as const].map((drawer) => ({
      type: "set_drawer",
      drawer,
    }));
    expect(permitModelActions(desks, calm).actions).toHaveLength(desks.length);
    const member = permitModelActions(desks, { ...calm, ownerDesk: false });
    expect(member.actions).toEqual([
      { type: "set_drawer", drawer: "notes" },
      { type: "set_drawer", drawer: "reports" },
    ]);
    expect(member.saveRefused).toBe(false);
  });
});

describe("who owns the desks", () => {
  it("is the owner with memory management, and no one else", () => {
    expect(ownsDesks({ role: "owner", memoryAccess: "manage" })).toBe(true);
    expect(ownsDesks({ role: "owner", memoryAccess: "read" })).toBe(false);
    expect(ownsDesks({ role: "admin", memoryAccess: "manage" })).toBe(false);
  });
});

describe("a reply from the model", () => {
  it("is read as her words, whether she is done, and her actions", () => {
    const reply = parseModelReply(
      JSON.stringify({ spokenReply: "Done.", endConversation: true, actions: [{ type: "cancel_pending" }] }),
    );
    expect(reply).toEqual({ spokenReply: "Done.", endConversation: true, actions: [{ type: "cancel_pending" }] });
    expect(
      parseModelReply(
        JSON.stringify({
          spokenReply: "Done.",
          endConversation: true,
          actions: [{ type: "cancel_pending" }, null, "x"],
        }),
      ),
    ).toBeNull();
    expect(parseModelReply(JSON.stringify({ spokenReply: "Hi" }))).toEqual({
      spokenReply: "Hi",
      endConversation: false,
      actions: [],
    });
  });

  it.each(['{"spokenReply": "cut off', "", "null", "[]x"])(
    "is refused when it is not the JSON asked for: %j",
    (text) => {
      expect(parseModelReply(text)).toBeNull();
    },
  );
});

describe("answers without the model", () => {
  const context = {
    firstName: "Pat",
    assistantName: "Cece",
    workspaceName: "Shop",
    surface: "evening" as const,
    viewMode: "focus" as const,
    orbState: "idle",
    activeLeadId: "",
    leads: [],
    preferences: {
      proactiveCallsEnabled: false,
      quietHoursEnabled: false,
      quietHoursStart: "",
      quietHoursEnd: "",
      callMinUrgency: "",
    },
  };

  it("uses a rule when one fits, whatever the reason the model is away", () => {
    expect(answerWithoutModel("dark mode please", context, "noAllowance").actions).toEqual([
      { type: "switch_theme", theme: "evening" },
    ]);
  });

  it("otherwise gives the reason, and never blames the microphone unless no model exists", () => {
    const lines = (Object.keys(WITHOUT_MODEL) as (keyof typeof WITHOUT_MODEL)[]).map(
      (reason) => answerWithoutModel("How should I price the new menu for March?", context, reason).spokenReply,
    );
    expect(new Set(lines).size).toBe(4);
    expect(lines.filter((line) => /didn't catch/.test(line))).toEqual([WITHOUT_MODEL.noModel]);
  });
});

describe("local time", () => {
  const at = new Date("2026-12-15T17:30:00Z");

  it("is the day and minute where the person is", () => {
    expect(localDay("Asia/Manila", at)).toBe("2026-12-16");
    expect(localDay("America/Los_Angeles", at)).toBe("2026-12-15");
    expect(localMinute("Asia/Manila", at)).toBe("2026-12-16 01:30");
  });

  it("writes the moment out with its offset for the model", () => {
    // The runtime's locale data decides the commas, so only the parts she reads are pinned.
    expect(localNow("Asia/Manila", at)).toMatch(
      /^Wednesday,? 16 December 2026,? (?:at )?01:30, Asia\/Manila \(UTC\+08:00\)$/,
    );
    expect(localNow("UTC", at)).toMatch(/^Tuesday,? 15 December 2026,? (?:at )?17:30, UTC \(UTC\+00:00\)$/);
  });
});
