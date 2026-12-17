import { expect, it } from "vitest";
import { readChatInput } from "../src/lib/chat/guardrails";
import { redactSensitive } from "@cecortex/domain";

it("scrubs pasted authorization headers and labeled keys without changing order numbers or emoji", async () => {
  const message = "Order A-301 👩‍💻\nAuthorization: Bearer demo.only-example_123\napi_key=example-value-8";
  const history = [{ role: "user", content: "a".repeat(990) + " sk-abcdefghijklmnopqrstuvw" }];
  const input = await readChatInput(
    new Request("https://example.test", { method: "POST", body: JSON.stringify({ message, history }) }),
    64000,
  );
  expect(input.status).toBe(200);
  expect(input.message).toContain("A-301 👩‍💻");
  expect(input.message).not.toMatch(/demo|example/);
  expect(input.history?.[0]?.content).not.toContain("sk-abc");
  expect(redactSensitive("API key rotation on Friday").redacted).toBe("API key rotation on Friday");
});
