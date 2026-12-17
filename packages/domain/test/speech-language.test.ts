import { describe, expect, it } from "vitest";
import {
  buildCeceRulesCore,
  isSpeechLanguage,
  isUnintelligibleSpeech,
  matchQuickReply,
  speechLanguageProfile,
  wordErrorRate,
  wordsForComparison,
} from "../src/index.js";

describe("speech language profiles", () => {
  it("keeps English fixed, as it was, so English is never guessed as another language", () => {
    expect(speechLanguageProfile("en")).toMatchObject({
      browserLang: "en-US",
      transcriptionLanguage: "en",
      elevenLabsLanguage: "en",
    });
  });

  it("tells each service Filipino, or lets it detect, with a prompt written in Taglish", () => {
    const fil = speechLanguageProfile("fil");
    expect(fil).toMatchObject({ browserLang: "fil-PH", transcriptionLanguage: undefined, elevenLabsLanguage: "fil" });
    expect(fil.transcriptionPrompt).toMatch(/Hey Cece/);
    expect(fil.transcriptionPrompt).toMatch(/i-follow up|bukas|Magkano/);
  });

  it("falls back to English for anything it does not know", () => {
    for (const value of [undefined, null, "", "tl", "FIL", 1]) {
      expect(isSpeechLanguage(value)).toBe(false);
      expect(speechLanguageProfile(value).transcriptionLanguage).toBe("en");
    }
  });
});

describe("word error rate", () => {
  it("is 0 for the same words however they are punctuated or hyphenated", () => {
    expect(wordErrorRate("Sige, i-send mo na kay Ana.", "sige isend mo na kay ana")).toBe(0);
    expect(wordsForComparison("Ano’ng balance?")).toEqual(["anong", "balance"]);
  });

  it("counts substitutions, insertions and deletions against the reference length", () => {
    expect(wordErrorRate("i-follow up mo si Ana", "follow up mo si Anna")).toBeCloseTo(2 / 5);
    expect(wordErrorRate("magkano ang balance", "magkano ang balance po")).toBeCloseTo(1 / 3);
    expect(wordErrorRate("magkano ang balance", "magkano")).toBeCloseTo(2 / 3);
  });

  it("scores a translation as wrong, which is what English-only recognition does to Taglish", () => {
    expect(wordErrorRate("i-send mo na bukas", "send it tomorrow")).toBeGreaterThan(0.7);
  });

  it("handles empty text on either side", () => {
    expect(wordErrorRate("", "")).toBe(0);
    expect(wordErrorRate("", "thank you")).toBe(1);
    expect(wordErrorRate("salamat", "")).toBe(1);
  });
});

describe("Tagalog the app understands without the model", () => {
  const asked = [{ role: "assistant", content: "Shall I send it?" }];

  it("does not drop short Tagalog answers as noise", () => {
    expect(isUnintelligibleSpeech("oo")).toBe(false);
    expect(isUnintelligibleSpeech("Opo")).toBe(false);
    expect(isUnintelligibleSpeech("hm")).toBe(true);
  });

  it("thanks, stops and closes in Tagalog, with or without po", () => {
    expect(matchQuickReply("Salamat po, Cece")).toMatchObject({ endConversation: true, actions: [] });
    expect(matchQuickReply("Wag!")).toMatchObject({ actions: [{ type: "cancel_pending" }] });
    expect(matchQuickReply("Teka lang")).toMatchObject({ actions: [{ type: "cancel_pending" }] });
    expect(matchQuickReply("Huwag mong i-send")).toMatchObject({ actions: [{ type: "cancel_pending" }] });
    expect(
      matchQuickReply("Wala na po", { history: [{ role: "assistant", content: "Anything else?" }] }),
    ).toMatchObject({ endConversation: true });
  });

  it("leaves a Tagalog yes to the model when she just asked something", () => {
    expect(matchQuickReply("Oo", { history: asked })).toBeNull();
    expect(matchQuickReply("Sige po", { history: asked })).toBeNull();
    expect(matchQuickReply("Sige")).toMatchObject({ spokenReply: "Very good." });
  });
});

describe("rules", () => {
  it("tell her to answer in the user's own mix of languages", () => {
    expect(buildCeceRulesCore(["glyph"])).toMatch(/natural Taglish/);
  });
});
