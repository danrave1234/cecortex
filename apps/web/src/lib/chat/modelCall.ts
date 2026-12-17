import { CECE_RULES_VERSION } from "@cecortex/domain";
import type { ToolCall } from "../connections/googleTools";
import { MAX_TOOL_CALLS, type AgentMessage, type ModelRound, type ModelUsage } from "./agentRuntime";
import { allowedChatModel, workspaceChat } from "./modelRegistry";
import { RESPONSE_JSON_SCHEMA } from "./replySchema";

/** The OpenAI adapter handles one streamed round. Only this module knows the wire format. */
const ENDPOINT = workspaceChat.endpoint;
const ROUND_TIMEOUT_MS = 18_000;

/** Models that take a reasoning effort in place of a temperature. */
const REASONING_MODEL = /^(gpt-[56]|o[1-9])/i;

/** The usage block OpenAI sends in the final stream chunk when `include_usage` is set. */
interface StreamUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

interface StreamChunk {
  choices?: Array<{
    delta?: {
      content?: string;
      tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
  }>;
  usage?: StreamUsage | null;
}

interface StreamedRound {
  content: string;
  calls: ToolCall[];
}

/** Reads one streamed round: her text, any tool calls, and the tokens the provider counted. */
async function readRound(stream: ReadableStream<Uint8Array>, usage: ModelUsage): Promise<StreamedRound> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const calls: ToolCall[] = [];
  let buffer = "";
  let content = "";
  let bytes = 0;
  let reported = false;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 1_000_000) {
      void reader.cancel().catch(() => {});
      throw new Error("Model stream exceeded limit");
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      let chunk: StreamChunk;
      try {
        chunk = JSON.parse(payload) as StreamChunk;
      } catch {
        throw new Error("Invalid model stream");
      }
      if (chunk.usage) {
        // A round has at most one receipt. Preserve it if a later chunk is malformed.
        const { prompt_tokens: input, completion_tokens: output, prompt_tokens_details: details } = chunk.usage;
        const cached = details?.cached_tokens ?? 0;
        if (
          reported ||
          typeof input !== "number" ||
          typeof output !== "number" ||
          ![input, output, cached].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 10000000) ||
          cached > input ||
          input === 0
        )
          throw new Error("Invalid model usage");
        usage.inputTokens += input;
        usage.outputTokens += output;
        usage.cachedInputTokens += cached;
        usage.reportedRounds++;
        reported = true;
      }
      const delta = chunk.choices?.[0]?.delta;
      // Tool calls arrive in pieces, keyed by their index.
      for (const part of delta?.tool_calls ?? []) {
        if (!Number.isInteger(part.index) || part.index < 0 || part.index >= MAX_TOOL_CALLS)
          throw new Error("Invalid tool index");
        const call = (calls[part.index] ??= { id: "", name: "", arguments: "" });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.name += part.function.name;
        if (part.function?.arguments) call.arguments += part.function.arguments;
      }
      if (delta?.content) {
        content += delta.content;
        if (content.length > 64000) throw new Error("Model reply exceeded limit");
      }
    }
  }
  if (Array.from(calls).some((call) => !call?.id || !call.name)) throw new Error("Incomplete tool call");
  return { content, calls };
}

function wireMessage(message: AgentMessage) {
  if ("calls" in message)
    return {
      role: "assistant",
      content: null,
      tool_calls: message.calls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments },
      })),
    };
  if (message.role === "tool") return { role: "tool", tool_call_id: message.id, content: message.content };
  return message;
}

export function openAiRound(apiKey: string, model: string): ModelRound {
  return async ({ messages, tools, signal, usage }) => {
    if (signal.aborted || !allowedChatModel(model, false)) return null;
    const body: Record<string, unknown> = {
      model,
      messages: messages.map(wireMessage),
      prompt_cache_key: "cece-rules-" + CECE_RULES_VERSION,
      stream: true,
      stream_options: { include_usage: true },
      response_format: { type: "json_schema", json_schema: RESPONSE_JSON_SCHEMA },
    };
    if (REASONING_MODEL.test(model)) body.reasoning_effort = tools.length ? "none" : "low";
    else body.temperature = 0.45;
    if (tools.length) body.tools = tools;
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(ROUND_TIMEOUT_MS)]),
    });
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => {});
      console.error("[cece-chat] OpenAI HTTP", response.status);
      return null;
    }
    return readRound(response.body, usage);
  };
}
