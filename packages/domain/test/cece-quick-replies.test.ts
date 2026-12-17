import { describe, expect, it } from "vitest";
import { isCancelRequest, matchQuickReply, normalizeQuickPhrase } from "../src/index.js";

const asked = (content: string) => [
  { role: "user", content: "Draft a reply to Ana" },
  { role: "assistant", content },
];

describe("normalizeQuickPhrase", () => {
  it("drops punctuation, her name and please at either end", () => {
    expect(normalizeQuickPhrase("Okay Cece, thanks!")).toBe("thanks");
    expect(normalizeQuickPhrase("Thank you, Cece.")).toBe("thank you");
    expect(normalizeQuickPhrase("Please mute.")).toBe("mute");
    expect(normalizeQuickPhrase("That’s enough")).toBe("that's enough");
    expect(normalizeQuickPhrase("  Hey   Cece  ")).toBe("");
    expect(normalizeQuickPhrase("")).toBe("");
  });
});

describe("matchQuickReply", () => {
  it("thanks her by name and ends the talk", () => {
    expect(matchQuickReply("Thanks, Cece!", { firstName: "Ana" })).toEqual({
      spokenReply: "You're welcome, Ana.",
      endConversation: true,
      actions: [],
    });
    expect(matchQuickReply("thank you so much")?.spokenReply).toBe("You're welcome.");
  });

  it("cancels pending actions on the device and in chat, even after a question", () => {
    for (const message of [
      "Stop.", "cancel", "Never mind", "nevermind", "forget it", "That's enough.",
      "Cancel please!", "Stop, Cece.", "Hey Cece, please cancel sending.", "Wait!",
      "Cancel it", "Hold on", "Cancel the email", "Undo", "Don’t send it", "Do not send",
      "Please, Cece, stop it", "Stop Cece please",
    ]) {
      expect(isCancelRequest(message)).toBe(true);
      expect(matchQuickReply(message, { history: asked("Anything else?") })).toEqual({
        spokenReply: "Stopped.",
        endConversation: true,
        actions: [{ type: "cancel_pending" }],
      });
    }
  });

  it("does not cancel on other commands or sign-offs", () => {
    for (const message of ["Thanks", "Don't stop", "Stop full screen", "Cancel my Friday meeting", "Mute", "Cece"]) {
      expect(isCancelRequest(message)).toBe(false);
    }
  });

  it("acknowledges okay when she asked nothing", () => {
    expect(matchQuickReply("Okay.", { history: asked("Ana's draft is on screen.") })).toEqual({
      spokenReply: "Very good.",
      endConversation: false,
      actions: [],
    });
    expect(matchQuickReply("got it")).toMatchObject({ spokenReply: "Very good." });
  });

  it("leaves okay, yes and no to the model when she just asked a question", () => {
    const history = asked("Shall I send it to Ana?");
    expect(matchQuickReply("Okay", { history })).toBeNull();
    expect(matchQuickReply("sounds good", { history })).toBeNull();
    expect(matchQuickReply("no", { history })).toBeNull();
    expect(matchQuickReply("yes")).toBeNull();
    expect(matchQuickReply("no")).toBeNull();
  });

  it("closes the talk on no thanks to anything else", () => {
    const history = asked("Done. Anything else?");
    for (const message of ["No thanks.", "nope", "That's it", "I'm good"]) {
      expect(matchQuickReply(message, { history })).toMatchObject({ endConversation: true, actions: [] });
    }
  });

  it("reads only her last line for the question", () => {
    const history = [...asked("Shall I send it?"), { role: "user", content: "yes" }, { role: "assistant", content: "Sent." }];
    expect(matchQuickReply("okay", { history })).toMatchObject({ spokenReply: "Very good." });
  });

  it("runs app controls whatever she said last", () => {
    const history = asked("Shall I send it?");
    expect(matchQuickReply("Mute", { history })?.actions).toEqual([{ type: "update_pref", muted: true }]);
    expect(matchQuickReply("unmute yourself")?.actions).toEqual([{ type: "update_pref", muted: false }]);
    expect(matchQuickReply("Open settings.")?.actions).toEqual([{ type: "set_drawer", drawer: "settings" }]);
    expect(matchQuickReply("voice settings")?.actions).toEqual([{ type: "set_drawer", drawer: "voice" }]);
    expect(matchQuickReply("close the panel")?.actions).toEqual([{ type: "set_drawer", drawer: "none" }]);
    expect(matchQuickReply("Go full screen")?.actions).toEqual([{ type: "browser_action", operation: "fullscreen" }]);
    expect(matchQuickReply("exit full screen")?.actions).toEqual([{ type: "browser_action", operation: "exit_fullscreen" }]);
    expect(matchQuickReply("refresh the page")?.actions).toEqual([{ type: "browser_action", operation: "reload" }]);
  });

  it("gives each answer its own action list", () => {
    const first = matchQuickReply("mute");
    first?.actions.splice(0);
    expect(matchQuickReply("mute")?.actions).toHaveLength(1);
  });

  it("sends anything longer or different to the model", () => {
    expect(matchQuickReply("Thanks, and draft a reply to Ana")).toBeNull();
    expect(matchQuickReply("Don't stop")).toBeNull();
    expect(matchQuickReply("Stop sending Ana emails")).toBeNull();
    expect(matchQuickReply("open the settings for billing")).toBeNull();
    expect(matchQuickReply("Hey Cece")).toBeNull();
    expect(matchQuickReply("")).toBeNull();
    expect(matchQuickReply("   ")).toBeNull();
    expect(matchQuickReply("https://example.com thanks")).toBeNull();
    expect(matchQuickReply(undefined as unknown as string)).toBeNull();
  });
});
