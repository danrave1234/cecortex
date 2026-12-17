import { describe, expect, it } from "vitest";
import { isUnintelligibleSpeech, redactSensitive } from "../src/index.js";

describe("redactSensitive", () => {
  it("leaves ordinary speech untouched", () => {
    const text = "Carlo wants to view Oakwood tomorrow at 2 PM, budget 48 million.";
    expect(redactSensitive(text)).toEqual({ redacted: text, kinds: [] });
    expect(redactSensitive("")).toEqual({ redacted: "", kinds: [] });
  });

  it("censors a card number in any common spacing", () => {
    expect(redactSensitive("my card is 4111 1111 1111 1111 okay")).toEqual({
      redacted: "my card is [card number] okay",
      kinds: ["card_number"],
    });
    expect(redactSensitive("4111-1111-1111-1111").redacted).toBe("[card number]");
    expect(redactSensitive("4111111111111111").kinds).toEqual(["card_number"]);
  });

  it("does not call a long number a card when the checksum fails", () => {
    const text = "order 4111 1111 1111 1112 shipped";
    expect(redactSensitive(text)).toEqual({ redacted: text, kinds: [] });
  });

  it("does not mistake a phone number or a date for a card", () => {
    expect(redactSensitive("call 0917 555 0123 on 2026-12-08").kinds).toEqual([]);
  });

  it("censors passwords, PINs and one-time codes but keeps the words around them", () => {
    expect(redactSensitive("the password is hunter2!").redacted).toBe("the password is [password]");
    expect(redactSensitive("Password: s3cret").redacted).toBe("Password: [password]");
    expect(redactSensitive("my PIN is 4821").redacted).toBe("my PIN is [security code]");
    expect(redactSensitive("the cvv 123 on the back").redacted).toBe("the cvv [security code] on the back");
    expect(redactSensitive("your verification code is 482913").redacted).toBe(
      "your verification code is [one-time code]",
    );
  });

  it("censors ID, bank account and secret key shapes", () => {
    expect(redactSensitive("SSN 123-45-6789").redacted).toBe("SSN [ID number]");
    expect(redactSensitive("account number is 0012 3456 7890").redacted).toBe(
      "account number is [account number]",
    );
    expect(redactSensitive("use sk-abcdefghijklmnop1234 for now").redacted).toBe("use [secret key] for now");
  });

  it("reports each kind once, in the order found", () => {
    const scan = redactSensitive("card 4111 1111 1111 1111, cvv 123, card 5500 0000 0000 0004");
    expect(scan.kinds).toEqual(["card_number", "security_code"]);
    expect(scan.redacted).toBe("card [card number], cvv [security code], card [card number]");
  });

  it("is stable when applied twice", () => {
    const once = redactSensitive("password is abc and card 4111 1111 1111 1111").redacted;
    expect(redactSensitive(once).redacted).toBe(once);
  });
});

describe("isUnintelligibleSpeech", () => {
  it("treats silence, punctuation and fillers as noise", () => {
    for (const text of ["", "   ", "...", "uh", "Um, hmm.", "mm mm"]) {
      expect(isUnintelligibleSpeech(text)).toBe(true);
    }
  });

  it("treats a stray syllable as noise", () => {
    expect(isUnintelligibleSpeech("k")).toBe(true);
    expect(isUnintelligibleSpeech("sh.")).toBe(true);
  });

  it("treats text in another script as mis-heard English", () => {
    expect(isUnintelligibleSpeech("你好，今天怎么样")).toBe(true);
    expect(isUnintelligibleSpeech("ありがとう")).toBe(true);
    expect(isUnintelligibleSpeech("привет")).toBe(true);
  });

  it("keeps English that contains a foreign name or word", () => {
    expect(isUnintelligibleSpeech("book the viewing for Señor Peña")).toBe(false);
    expect(isUnintelligibleSpeech("tell 李 the villa is available tomorrow")).toBe(false);
  });

  it("keeps short real answers and commands", () => {
    for (const text of ["yes", "No.", "ok", "hi", "2", "stop", "lock it in", "um, yes"]) {
      expect(isUnintelligibleSpeech(text)).toBe(false);
    }
  });
});
