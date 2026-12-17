import { validBatch } from "./guardrails";
import type { ToolCall } from "../connections/googleTools";
import type { ToolGateway } from "./toolGateway";
import { workspaceChat, type Counts } from "./modelRegistry";

const MAX_TOOL_ROUNDS = workspaceChat.maxToolRounds;
export const MAX_TOOL_CALLS = workspaceChat.maxToolCalls;

export interface ModelUsage extends Counts {
  rounds: number;
  reportedRounds: number;
  toolCalls: number;
}

export type AgentMessage =
  | { role: "system" | "user" | "assistant"; content: string }
  | { role: "assistant"; calls: ToolCall[] }
  | { role: "tool"; id: string; content: string };

export interface RoundInput {
  messages: readonly AgentMessage[];
  tools: ToolGateway["tools"];
  usage: ModelUsage;
  signal: AbortSignal;
}

export type ModelRound = (input: RoundInput) => Promise<{ content: string; calls: ToolCall[] } | null>;

type Outcome =
  | { kind: "reply"; json: string }
  | { kind: "tool_refused" | "no_reply" | "cancelled" | "budget_stop" | "source_unavailable" };

/** One controller per turn. The model only requests reads. The route owns every proposed write. */
export async function runAgent(input: {
  messages: readonly AgentMessage[];
  gateway: ToolGateway;
  model: ModelRound;
  canContinue?: (usage: Readonly<ModelUsage>) => boolean;
  signal: AbortSignal;
}): Promise<Outcome & { usage: ModelUsage }> {
  const { gateway, model, signal } = input;
  const usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, rounds: 0, reportedRounds: 0, toolCalls: 0 };
  const messages = [...input.messages];
  let remaining: number = MAX_TOOL_CALLS;
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      if (signal.aborted) return { kind: "cancelled", usage };
      if (input.canContinue && !input.canContinue(usage)) return { kind: "budget_stop", usage };
      const tools = remaining && round < MAX_TOOL_ROUNDS ? gateway.tools : [];
      usage.rounds++;
      const result = await model({ messages: [...messages], tools, usage, signal });
      if (signal.aborted) return { kind: "cancelled", usage };
      if (!result) break;
      const { calls, content } = result;
      if (!calls.length) {
        if (!content.trim()) break;
        return { kind: "reply", json: content, usage };
      }
      // Reject a mixed batch before even the authorized reads can start.
      if (calls.length > remaining || !validBatch(calls, tools)) return { kind: "tool_refused", usage };
      if (input.canContinue && !input.canContinue(usage)) return { kind: "budget_stop", usage };
      usage.toolCalls += calls.length;
      remaining -= calls.length;
      messages.push({ role: "assistant", calls });
      const before = gateway.uniqueReads;
      const results = await Promise.all(calls.map((call) => gateway.read(call, signal)));
      if (signal.aborted) return { kind: "cancelled", usage };
      if (gateway.referenceUnavailable) return { kind: "source_unavailable", usage };
      // A repeated batch added no evidence. Give the model one answer-only round.
      if (before !== undefined && gateway.uniqueReads === before) remaining = 0;
      results.forEach((value, i) => messages.push({ role: "tool", id: calls[i]!.id, content: value }));
    }
  } catch {
    // Provider and connector exceptions may contain customer data.
    if (!signal.aborted) console.error("[cece-chat] agent round failed");
  }
  return { kind: signal.aborted ? "cancelled" : "no_reply", usage };
}
