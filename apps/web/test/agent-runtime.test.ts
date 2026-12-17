import { describe, it, expect, vi } from "vitest";
import { runAgent, type ModelRound, type RoundInput } from "../src/lib/chat/agentRuntime";
import { GOOGLE_TOOLS } from "../src/lib/connections/googleTools";
import { openAiRound } from "../src/lib/chat/modelCall";

const call = (id: string, args = JSON.stringify({ query: "invoice" })) => ({
  id,
  name: "email_search",
  arguments: args,
});
function run(model: ModelRound, controller = new AbortController()) {
  const read = vi.fn(async () => "result");
  const result = runAgent({
    model,
    signal: controller.signal,
    gateway: { tools: GOOGLE_TOOLS, read },
    messages: [
      { role: "system", content: "rules" },
      { role: "user", content: "Find invoices" },
    ],
  });
  return { read, result };
}
describe("agent runtime", () => {
  it.each([
    { ...call("b"), name: "not_granted" },
    call("a"),
    call("b", "{"),
    call("b", "[]"),
    call("b", "{}"),
    call("b", JSON.stringify({ query: 42 })),
    call("b", JSON.stringify({ query: "password is red violet" })),
    call("b", JSON.stringify({ query: "invoice", tenantId: "other" })),
  ])("refuses a whole batch when the second read is invalid", async (bad) => {
    const { read, result } = run(async () => ({ content: "", calls: [call("a"), bad] }));
    expect((await result).kind).toBe("tool_refused");
    expect(read).not.toHaveBeenCalled();
  });
  it("caps total reads across parallel batches", async () => {
    const model = vi.fn(async () => ({ content: "", calls: Array.from({ length: 5 }, (_, i) => call(String(i))) }));
    const { read, result } = run(model);
    expect((await result).kind).toBe("tool_refused");
    expect(read).toHaveBeenCalledTimes(5);
    expect(model).toHaveBeenCalledTimes(2);
  });
  it("keeps tool order, counts usage and allows only an answer on the final round", async () => {
    let rounds = 0;
    const { read, result } = run(async ({ usage, tools, messages }) => {
      usage.inputTokens += 10;
      usage.outputTokens += 2;
      if (++rounds < 4) return { content: "", calls: [call("first"), call("second")] };
      expect(tools).toEqual([]);
      expect(messages.slice(-2)).toEqual([
        { role: "tool", id: "first", content: "result" },
        { role: "tool", id: "second", content: "result" },
      ]);
      return { content: "", calls: [call("last")] };
    });
    expect(await result).toMatchObject({ kind: "tool_refused", usage: { inputTokens: 40, outputTokens: 8 } });
    expect(read).toHaveBeenCalledTimes(6);
  });
  it("stops before reads on cancellation and preserves the billed round", async () => {
    const controller = new AbortController();
    const { read, result } = run(async ({ usage }) => {
      usage.outputTokens += 4;
      controller.abort();
      return { content: "", calls: [call("a")] };
    }, controller);
    expect(await result).toMatchObject({ kind: "cancelled", usage: { outputTokens: 4 } });
    expect(read).not.toHaveBeenCalled();
  });
  it("does not log upstream response bodies or exceptions", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const upstream = vi
      .fn()
      .mockResolvedValueOnce(new Response("private details", { status: 400 }))
      .mockRejectedValueOnce(new Error("private details"));
    vi.stubGlobal("fetch", upstream);
    try {
      for (let i = 0; i < 2; i++)
        expect((await run(openAiRound("fixture", "gpt-5.4-mini")).result).kind).toBe("no_reply");
      expect(JSON.stringify(error.mock.calls)).not.toContain("private details");
    } finally {
      error.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it("returns the usage of previous reads when a later round is unavailable", async () => {
    const model = vi.fn(async ({ usage }: RoundInput) => {
      usage.inputTokens += 2;
      return usage.inputTokens === 2 ? { calls: [call("a")], content: "" } : null;
    });
    expect(await run(model).result).toMatchObject({ kind: "no_reply", usage: { inputTokens: 4 } });
  });
});
