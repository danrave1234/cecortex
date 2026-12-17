import { expect, it, vi } from "vitest";
import { createToolGateway } from "../src/lib/chat/toolGateway";
import { runAgent } from "../src/lib/chat/agentRuntime";
import { searchEmail } from "../src/lib/connections/google";
vi.mock("../src/lib/connections/google", () => ({ searchEmail: vi.fn(async () => [{ subject: "budget" }]) }));
const gateway = () =>
  createToolGateway({
    userId: "person",
    tenantId: "office",
    timeZone: "UTC",
    businessProfile: "",
    ownerDesk: false,
    google: { readEmail: true, readCalendar: false, draftEmail: false, sendEmail: false, createEvent: false },
    facebook: false,
    messenger: false,
    linkedPages: false,
    reference: null,
  });
it("coalesces equivalent reads across parallel and later rounds, not different queries or turns", async () => {
  for (const count of [2, 4]) {
    const tools = gateway();
    const call = (id: string, query: string) => ({
      id,
      name: "email_search",
      arguments: JSON.stringify({ query }, null, id.length),
    });
    let rounds = 0;
    const seen: string[] = [];
    const result = await runAgent({
      messages: [],
      gateway: tools,
      signal: new AbortController().signal,
      model: async ({ messages }) => {
        if (++rounds === 1) return { calls: [call("a", "invoice"), call("bb", "invoice")], content: "" };
        if (rounds === 2) return { calls: [call("c", "invoice"), call("d", "receipt")], content: "" };
        for (const msg of messages) if (msg.role === "tool") seen.push(msg.id);
        return { calls: [], content: "done" };
      },
    });
    expect(result.kind).toBe("reply");
    expect(seen).toEqual(["a", "bb", "c", "d"]);
    expect(searchEmail).toHaveBeenCalledTimes(count);
    expect(tools.cards).toHaveLength(2);
    expect(tools.readOutside).toBe(true);
  }
});
it("asks for a final answer instead of looping when a whole round repeats prior reads", async () => {
  const offered: number[] = [];
  const result = await runAgent({
    messages: [],
    signal: new AbortController().signal,
    gateway: gateway(),
    model: async ({ tools }) => {
      offered.push(tools.length);
      return tools.length
        ? {
            calls: [{ id: String(offered.length), name: "email_search", arguments: '{"query":"invoice"}' }],
            content: "",
          }
        : { calls: [], content: "answer" };
    },
  });
  expect(result.kind).toBe("reply");
  expect(offered).toHaveLength(3);
  expect(offered.at(-1)).toBe(0);
});
