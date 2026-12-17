import { describe, expect, it } from "vitest";
import { prepareForSpeech } from "../src/index.js";

describe("prepareForSpeech", () => {
  it("returns an empty string for empty or whitespace-only input", () => {
    expect(prepareForSpeech("")).toBe("");
    expect(prepareForSpeech("  \n\t ")).toBe("");
  });

  it("turns dashes into pauses", () => {
    expect(prepareForSpeech("Hey Maria — Carlo wants to view tomorrow.")).toBe(
      "Hey Maria, Carlo wants to view tomorrow.",
    );
    expect(prepareForSpeech("Done - sent to Carlo.")).toBe("Done, sent to Carlo.");
  });

  it("reads a dash between numbers as a range but keeps hyphenated dates", () => {
    expect(prepareForSpeech("Quiet hours 10–7.")).toBe("Quiet hours 10 to 7.");
    expect(prepareForSpeech("Due 2026-12-08.")).toBe("Due 2026-12-08.");
  });

  it("says money in spoken order", () => {
    expect(prepareForSpeech("₱48M on Seaside Villa.")).toBe("48 million pesos on Seaside Villa.");
    expect(prepareForSpeech("It is $39/mo.")).toBe("It is 39 dollars per month.");
    expect(prepareForSpeech("Budget: $2.5M")).toBe("Budget: 2.5 million dollars.");
    expect(prepareForSpeech("About 12K views")).toBe("About 12 thousand views.");
  });

  it("leaves lower-case unit suffixes alone", () => {
    expect(prepareForSpeech("The lot is 5m wide.")).toBe("The lot is 5m wide.");
  });

  it("expands common written shorthand", () => {
    expect(prepareForSpeech("Oakwood 3BR · Tomorrow 2pm · Cash")).toBe(
      "Oakwood 3-bedroom, Tomorrow 2 PM, Cash.",
    );
    expect(prepareForSpeech("Up 12% w/ parking & storage")).toBe(
      "Up 12 percent with parking and storage.",
    );
    expect(prepareForSpeech("120 sqm, e.g. the corner unit")).toBe(
      "120 square meters, for example, the corner unit.",
    );
  });

  it("normalises clock times", () => {
    expect(prepareForSpeech("Viewing at 2:30 p.m. sharp")).toBe("Viewing at 2:30 PM sharp.");
    expect(prepareForSpeech("Call at 10AM")).toBe("Call at 10 AM.");
  });

  it("drops markdown, list markers, emoji and links", () => {
    expect(prepareForSpeech("**Three** waiting:\n- Carlo\n- Hannah 🎉")).toBe(
      "Three waiting: Carlo. Hannah.",
    );
    expect(prepareForSpeech("See [the listing](https://example.com/a) or https://example.com/b")).toBe(
      "See the listing or the link.",
    );
  });

  it("reads parentheses and quotes as plain speech", () => {
    expect(prepareForSpeech('Carlo (cash buyer) said "yes".')).toBe("Carlo, cash buyer, said yes.");
  });

  it("respells whole words only, case-sensitively", () => {
    const respell = { Cece: "See-see" };
    expect(prepareForSpeech("Say Hey Cece.", { respell })).toBe("Say Hey See-see.");
    expect(prepareForSpeech("Cecelia called.", { respell })).toBe("Cecelia called.");
    expect(prepareForSpeech("cece", { respell })).toBe("cece.");
  });

  it("ignores an empty respelling key", () => {
    expect(prepareForSpeech("Hello there.", { respell: { "": "x" } })).toBe("Hello there.");
  });

  it("is stable when applied twice", () => {
    const once = prepareForSpeech("Hey Maria — ₱48M · 3BR (cash) at 2pm");
    expect(prepareForSpeech(once)).toBe(once);
  });
});
