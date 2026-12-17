import { describe, expect, it } from "vitest";
import {
  isValidEmail,
  isValidUsername,
  parseSignInIdentifier,
  passwordProblem,
  PASSWORD_MAX_LENGTH,
} from "../src/index.js";

describe("parseSignInIdentifier", () => {
  it("reads an email address, lower-cased and trimmed", () => {
    expect(parseSignInIdentifier("  Maria@SantosRealty.ph ")).toEqual({ kind: "email", email: "maria@santosrealty.ph" });
  });

  it("reads a username, lower-cased and trimmed", () => {
    expect(parseSignInIdentifier(" Maria.Santos ")).toEqual({ kind: "username", username: "maria.santos" });
    expect(parseSignInIdentifier("dan_99")).toEqual({ kind: "username", username: "dan_99" });
  });

  it("rejects what is neither", () => {
    for (const value of ["", "   ", "ab", "no spaces", "maria@", "@maria", "a@b", ".maria", "maria.", "ma..ria", "x".repeat(31), null, 5, {}]) {
      expect(parseSignInIdentifier(value)).toBeNull();
    }
  });
});

describe("username and email shape", () => {
  it("accepts ordinary usernames and refuses unsafe ones", () => {
    expect(isValidUsername("cece")).toBe(true);
    expect(isValidUsername("a_b.c")).toBe(true);
    expect(isValidUsername("Cece")).toBe(false);
    expect(isValidUsername("ce ce")).toBe(false);
    expect(isValidUsername("cece@x")).toBe(false);
  });

  it("accepts addresses with a domain and refuses others", () => {
    expect(isValidEmail("a@b.co")).toBe(true);
    expect(isValidEmail("a b@c.co")).toBe(false);
    expect(isValidEmail(`${"a".repeat(250)}@b.co`)).toBe(false);
  });
});

describe("passwordProblem", () => {
  it("accepts passwords of a usable length", () => {
    expect(passwordProblem("correct horse")).toBeNull();
    expect(passwordProblem("12345678")).toBeNull();
  });

  it("explains what is wrong with the rest", () => {
    expect(passwordProblem("short")).toMatch(/at least 8/);
    expect(passwordProblem(undefined)).toMatch(/at least 8/);
    expect(passwordProblem("        ")).toMatch(/only spaces/);
    expect(passwordProblem("a".repeat(PASSWORD_MAX_LENGTH + 1))).toMatch(/at most 72/);
    // Length is counted in bytes: 25 three-byte characters are 75 bytes.
    expect(passwordProblem("€".repeat(25))).toMatch(/at most 72/);
    expect(passwordProblem("€".repeat(24))).toBeNull();
    // Emoji are four bytes each: 18 fit, 19 do not.
    expect(passwordProblem("🔑".repeat(18))).toBeNull();
    expect(passwordProblem("🔑".repeat(19))).toMatch(/at most 72/);
  });
});
