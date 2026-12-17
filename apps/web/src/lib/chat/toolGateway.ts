import { redactSensitive } from "@cecortex/domain";
import { BUSINESS_TOOLS, businessToolsReady, runBusinessTool } from "../businessSnapshot";
import type { CeceClientAction } from "../ceceActions";
import { FACEBOOK_TOOLS, MESSENGER_TOOLS, runFacebookTool } from "../connections/facebookTools";
import type { GoogleCapabilities } from "../connections/google";
import { availableGoogleTools, runGoogleTool, type ToolCall, type ToolOutcome } from "../connections/googleTools";
import { REFERENCE_TOOL, type mcpReference } from "../connections/mcpReference";

interface ToolDefinition {
  function: {
    name: string;
    parameters: {
      properties: Readonly<Record<string, { type: string | readonly string[] }>>;
      required: readonly string[];
    };
  };
}

export interface ToolGateway {
  /** Present for deduplicating gateways. Never infer progress from a tool's text. */
  readonly uniqueReads?: number;
  readonly referenceUnavailable?: boolean;
  tools: readonly ToolDefinition[];
  read(call: ToolCall, signal: AbortSignal): Promise<string>;
}

type Read = (call: ToolCall, signal: AbortSignal) => Promise<ToolOutcome>;

interface Access {
  tenantId: string;
  userId: string;
  timeZone: string;
  businessProfile: string;
  google: GoogleCapabilities | null;
  facebook: boolean;
  messenger: boolean;
  ownerDesk: boolean;
  reference: ReturnType<typeof mcpReference>;
  linkedPages: boolean;
}

/** Register the schema and its executor together, scoped to this turn's resolved identity. */
export function createToolGateway(access: Access) {
  const { tenantId, userId, timeZone, businessProfile } = access;
  const tools: ToolDefinition[] = [];
  const readers = new Map<string, Read>();
  const seen = new Set<string>();
  const singleReads = new Set<string>();
  function register(definitions: readonly ToolDefinition[], read: Read, once = false) {
    for (const tool of definitions) {
      const name = tool.function.name;
      tools.push(tool);
      readers.set(name, read);
      if (once) singleReads.add(name);
    }
  }
  if (access.google)
    register(availableGoogleTools(access.google), (call) => runGoogleTool(call, userId, tenantId, timeZone));
  if (access.facebook) {
    const read = (call: ToolCall) => runFacebookTool(call, userId, tenantId);
    register(FACEBOOK_TOOLS, read);
    if (access.messenger) register(MESSENGER_TOOLS, read);
  }
  if (access.ownerDesk && businessToolsReady()) {
    register(BUSINESS_TOOLS, (call) => runBusinessTool(call, { userId, tenantId, timeZone, businessProfile }), true);
  }
  const reference = access.reference;
  if (access.ownerDesk && reference) register([REFERENCE_TOOL], (_, signal) => reference(signal), true);

  const cards: CeceClientAction[] = [];
  let readOutside = access.linkedPages;
  let referenceUnavailable = false;
  async function read(call: ToolCall, signal: AbortSignal) {
    const reader = readers.get(call.name);
    if (!reader || signal.aborted) throw new Error("Unavailable tool");
    // The runtime has validated the whole batch as flat arguments. Reserve before
    // awaiting I/O so parallel requests share a single card and one prompt payload.
    const args = JSON.parse(call.arguments) as Record<string, unknown>;
    const key = singleReads.has(call.name)
      ? call.name
      : JSON.stringify([
          call.name,
          Object.keys(args)
            .sort()
            .map((name) => [name, args[name]]),
        ]);
    if (seen.has(key)) return JSON.stringify({ note: "Already read this turn. Use the first result." });
    seen.add(key);
    // Reserve card positions in request order even when the reads finish out of order.
    const slot = cards.length++;
    const outcome = await reader(call, signal);
    if (outcome.card.type !== "used_tool") throw new Error("Unexpected tool result");
    if (call.name === REFERENCE_TOOL.function.name && outcome.card.failed) referenceUnavailable = true;
    readOutside ||= outcome.readOutside;
    cards[slot] = {
      ...outcome.card,
      label: redactSensitive(outcome.card.label).redacted,
      detail: outcome.card.detail ? redactSensitive(outcome.card.detail).redacted : undefined,
    };
    // Redact values individually so a multiword secret cannot consume JSON delimiters.
    if (outcome.content.length > 64000) throw new Error("Tool result exceeded limit");
    return JSON.stringify(JSON.parse(outcome.content), (_, value: unknown) =>
      typeof value === "string" ? redactSensitive(value).redacted : value,
    );
  }

  return {
    // Native reads have no per-call fee here. A remote reference supplies no price receipt.
    get toolFeesMicros() {
      return seen.has(REFERENCE_TOOL.function.name) ? null : 0;
    },
    get referenceUnavailable() {
      return referenceUnavailable;
    },
    get uniqueReads() {
      return seen.size;
    },
    // A reference can inform the answer, never the arguments of another provider call.
    get tools() {
      return seen.has(REFERENCE_TOOL.function.name) ? [] : tools;
    },
    read,
    cards,
    get readOutside() {
      return readOutside;
    },
  };
}
