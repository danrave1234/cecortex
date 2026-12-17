import { clampText, redactSensitive, sanitizeChatHistory, TURN_LIMITS } from "@cecortex/domain";
import { boundedText } from "../boundedText";
import type { ToolCall } from "../connections/googleTools";
import type { ToolGateway } from "./toolGateway";
import { RESPONSE_JSON_SCHEMA, type ModelReply } from "./replySchema";

export async function readChatInput(request: Request, maxBodyBytes: number) {
  try {
    const body = await boundedText(request.body, maxBodyBytes);
    if (body === null) return { status: 413, error: "Request is too large." } as const;
    const raw: unknown = JSON.parse(body);
    if (!isRecord(raw)) return { status: 400, error: "Invalid JSON body." } as const;
    // Cutting a command could lose a final condition such as "only after I approve".
    if (typeof raw.message === "string" && raw.message.length > TURN_LIMITS.messageChars)
      return { status: 413, error: "Please shorten your message." } as const;
    const message = redactSensitive(clampText(raw.message, TURN_LIMITS.messageChars)).redacted;
    if (!message) return { status: 400, error: "Missing message." } as const;
    // The body is already byte-bounded. Redact before clipping a turn: otherwise a
    // credential at the cutoff can be too short for the detector to recognize.
    const history = sanitizeChatHistory(raw.history, TURN_LIMITS.historyTurns, maxBodyBytes).map((turn) => ({
      ...turn,
      content: clampText(redactSensitive(turn.content).redacted, TURN_LIMITS.historyTurnChars),
    }));
    return {
      status: 200,
      message,
      history,
      context: isRecord(raw.context) ? raw.context : {},
      includeAudio: raw.includeAudio === true,
      timeZone: raw.timeZone,
    } as const;
  } catch {
    return { status: 400, error: "Invalid JSON body." } as const;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validBatch(calls: ToolCall[], tools: ToolGateway["tools"]): boolean {
  const ids = new Set<string>();
  for (const call of calls) {
    const tool = tools.find((t) => t.function.name === call.name);
    if (!tool || !call.id || ids.has(call.id) || call.id.length > 256 || call.arguments.length > 4096) return false;
    ids.add(call.id);
    let args: unknown;
    try {
      args = JSON.parse(call.arguments);
    } catch {
      return false;
    }
    if (!isRecord(args)) return false;
    // These reads accept flat, typed fields only. Optional defaults are resolved by the connector.
    const { properties, required } = tool.function.parameters;
    for (const [key, value] of Object.entries(args)) {
      if (!Object.hasOwn(properties, key)) return false;
      const type = properties[key]!.type;
      const allowed = typeof type === "string" ? [type] : type;
      const kind = value === null ? "null" : Number.isSafeInteger(value) ? "integer" : typeof value;
      if (!allowed.includes(kind)) return false;
      if (typeof value === "string" && (value.length > 1500 || redactSensitive(value).redacted !== value)) return false;
    }
    for (const key of required) {
      const type = properties[key]!.type;
      if (typeof type !== "string" && type.includes("null")) continue;
      if (call.name === "calendar_events" && !("from" in args) && !("to" in args)) continue;
      if (!Object.hasOwn(args, key) || (typeof args[key] === "string" && !args[key].trim())) return false;
    }
  }
  return true;
}

/** Never silently rewrite a proposed recipient, draft, event or other action. */
export function checkReply(reply: ModelReply) {
  if (typeof reply.spokenReply !== "string" || !reply.spokenReply.trim()) return null;
  const shapes = RESPONSE_JSON_SCHEMA.schema.properties.actions.items.anyOf;
  for (const action of reply.actions) {
    const shape = shapes.find((item) => item.properties.type.enum[0] === action.type);
    if (!shape) return null;
    // Verify each supplied field against the same schema used by the provider. Omitted
    // fields still go through the action-specific defaults and checks in normalizeSchemaActions.
    const fields: Record<string, { type: string | string[]; enum?: unknown[] }> = shape.properties;
    for (const [name, value] of Object.entries(action)) {
      if (!Object.hasOwn(fields, name)) return null;
      const field = fields[name]!;
      const kinds = typeof field.type === "string" ? [field.type] : field.type;
      if (!kinds.includes(value === null ? "null" : typeof value) || (field.enum && !field.enum.includes(value)))
        return null;
      if (typeof value === "string" && redactSensitive(value).redacted !== value) return null;
    }
  }
  return { ...reply, spokenReply: redactSensitive(reply.spokenReply).redacted };
}
