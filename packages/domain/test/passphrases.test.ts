import { describe, expect, it } from "vitest";
import { redactSensitive } from "../src/heard-speech";

describe("spoken credentials", () => {
  it.each(["passphrase is ", "pass phrase: ", "password = ", "passcode was "])(
    "masks the full line after %s",
    (lead) => {
      const input = lead + "violet meadow 42!\nInvoice 475 is due";
      const safe = redactSensitive(input).redacted;
      expect(safe).toBe(lead + "[password]\nInvoice 475 is due");
      expect(redactSensitive(safe).redacted).toBe(safe);
    },
  );
  it("keeps ordinary business requests intact", () => {
    const text = "Send the password reset instructions for order 4748.";
    expect(redactSensitive(text).redacted).toBe(text);
  });
});
