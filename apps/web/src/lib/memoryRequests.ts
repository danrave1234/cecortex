import type { CeceClientAction } from "./ceceActions";

interface SavedFact {
  clientName: string;
  fact: string;
  category?: string;
}

type History = readonly { role: string; content: string }[];

interface MemoryReply {
  spokenReply: string;
  actions: CeceClientAction[];
}

const key = (name: string) => name.trim().replace(/\s+/g, " ").normalize("NFC").toLowerCase();

/** Keep both names when there is a collision so the caller can ask for clarification. */
export function clientCandidates<T extends SavedFact>(facts: readonly T[], requested: string): T[] {
  const name = key(requested);
  if (!name) return [];
  return facts.filter(({ clientName }) => {
    const subject = key(clientName);
    return subject === name || subject.split(" ")[0] === name;
  });
}

/** A first name alone is safe only if it identifies one saved subject. */
export function clientFacts<T extends SavedFact>(facts: readonly T[], requested: string): T[] {
  const matches = clientCandidates(facts, requested);
  return new Set(matches.map((m) => key(m.clientName))).size === 1 ? matches : [];
}

const stripGreeting = (message: string) => message.trim()
  .replace(/^(?:(?:hey\s+)?cece[,\s]+)?(?:please[,\s]+)?/i, "");

function recallRequest(command: string) {
  return command.match(/^what (?:else )?do you (?:remember|know)(?: about (.+))?$/i) ??
    command.match(/^(?:tell me about|what have you saved (?:for|about)) (.+)$/i);
}

const topics = {
  budget: /\b(?:budgets?|price range|spending limit|can spend|can afford)\b/i,
  preference: /\b(?:preferences?|prefers?|likes?)\b/i,
  timeline: /\b(?:timeline|deadline|target date|due date|timing)\b/i,
  product: /\b(?:products?|property|properties)\b/i,
};
type Topic = keyof typeof topics;
interface ClientRequest {
  subject?: string;
  topic?: Topic;
  mode: "recall" | "model" | "needsName";
  followUp: boolean;
}

export function matchesTopic(fact: Pick<SavedFact, "category" | "fact">, topic: Topic) {
  return fact.category === topic || topics[topic].test(fact.fact);
}

const clean = (message: string) => stripGreeting(message).replace(/[.?!]+$/, "")
  .replace(/,?\s+please$/i, "").replace(/\s+/g, " ").normalize("NFC").trim();
const person = /^(?:she|her|he|him|his|they|them|their|that client|this client)$/i;
const needsName: ClientRequest = { mode: "needsName", followUp: true };

function validName(name: string): boolean {
  return /^[\p{L}\p{M}’'-]+(?: [\p{L}\p{M}’'-]+){0,4}$/u.test(name) &&
    !/\b(?:and|or|versus|vs|about|with|from|for|to|that|this|if|the|our|my|client|general|she|he|him|her|his|they|their|them|it|i|we|you|what|when|where|who|how|why|is|has|prefers|wants|likes|needs)\b/i.test(name);
}

/** History can identify whom to look up. It is never a source of facts or permission to change them. */
function clientRequest(command: string, previous?: ClientRequest): ClientRequest | undefined {
  const recall = recallRequest(command)?.[1]?.replace(/^(?:my )?client\s+/i, "");
  const detail = (recall ?? command).replace(/^and /i, "")
    .replace(/^(?:what(?:['’]s| is| was| are| were| about)|how about|when (?:is|was)) /i, "");
  const field = detail.match(/^(?:(?:(her|his|their|the)|(.+?)(?:['’]s|['’])) )?(budget|price range|preferences?|timeline|deadline|target date|due date|timing|products?|property)$/i);
  const prefer = command.match(/^what (?:do|does|did) (.+?) (?:prefer|like)$/i);
  const topic = prefer ? "preference" : field
    ? (Object.keys(topics) as Topic[]).find((t) => topics[t].test(field[3]!))
    : undefined;
  if (topic) {
    const owner = prefer?.[1] ?? field?.[2] ?? field?.[1];
    if (owner && person.test(owner)) return { subject: previous?.subject, topic, mode: "recall", followUp: true };
    if (owner && validName(owner)) return { subject: owner, topic, mode: "recall", followUp: false };
    if ((!owner || key(owner) === "the") && previous) {
      return { subject: previous.subject, topic, mode: "recall", followUp: true };
    }
  }
  const about = command.match(/^(?:what about|how about|and) (.+)$/i)?.[1];
  const name = recall ?? about;
  if (name && person.test(name)) return { subject: previous?.subject, mode: "recall", followUp: true };
  if (recall) return { subject: recall, mode: "recall", followUp: false };
  if (about && previous && validName(about)) {
    return { subject: about, topic: previous.topic, mode: "recall", followUp: true };
  }
  // After "What do you remember about Ana?", a fuller name can resolve the ambiguity.
  if (previous?.subject && !previous.subject.includes(" ")) {
    const fullName = command.replace(/^(?:i meant|i mean|it's|it’s) /i, "");
    if (key(fullName).startsWith(key(previous.subject) + " ") && validName(fullName)) {
      return { subject: fullName, topic: previous.topic, mode: "recall", followUp: true };
    }
  }
  if (/^(?:remember|save|store|forget|delete|remove) (?:that |about )?(?:she|he|they|her|him|his|them|their)\b/i.test(command)) {
    return needsName;
  }
  const target = command.match(/^(?:(?:when|how) should i (?:call|contact|email|follow up with)|(?:draft|write|prepare|send) (?:a |an )?(?:reply|message|email|follow[- ]up(?: email)?) (?:for|to)) (.+)$/i)?.[1];
  if (target && validName(target)) return { subject: target, mode: "model", followUp: false };
  if ((previous || target) && /\b(?:she|he|they|her|him|his|them|their)\b/i.test(command)) {
    if (target && !/^(?:her|him|them)\b/i.test(target)) return needsName;
    return { subject: previous?.subject, mode: "model", followUp: true };
  }
  return undefined;
}

/** Only a short, unbroken run of user turns may carry a client across questions. */
export function clientRequestForTurn(message: string, history: History = []): ClientRequest | undefined {
  let previous: ClientRequest | undefined;
  for (const turn of history.filter((turn) => turn.role === "user").slice(-3)) {
    const command = clean(turn.content);
    previous = clientRequest(command, previous);
    if (!previous) {
      const statement = command.match(/^(?:remember (?:that )?)?(?:(?:my )?client )?(.+?) (?:is|wants|prefers|needs|likes|has|submitted)\b/i);
      if (statement?.[1] && validName(statement[1]) && !/\b(?:and|or|versus|vs)\b/i.test(command)) {
        previous = { subject: statement[1], mode: "recall", followUp: false };
      }
    }
    if (previous?.subject && !validName(previous.subject)) previous = undefined;
  }
  return clientRequest(clean(message), previous);
}

export function isClientFollowUp(message: string, history: History = []): boolean {
  return clientRequestForTurn(message, history)?.followUp === true;
}

/** Used only to rank saved facts, never to rewrite a user instruction. */
export function memoryQuery(message: string, history: History = []): string {
  const request = clientRequestForTurn(message, history);
  return request?.followUp && request.subject ? request.subject + " " + message : message;
}

/** Read-only and opt-out commands also work when the model is unavailable. */
export function memoryLookup(message: string, memories: readonly SavedFact[], canRead = true, history: History = []): MemoryReply | null {
  const command = clean(message);
  if (/^(?:don['’]?t|do not|never)\s+(?:remember|save|store)\b/i.test(command)) {
    return { spokenReply: "I won’t save that to memory.", actions: [] };
  }

  const recall = recallRequest(command);
  const request = clientRequestForTurn(message, history);
  const show = /^(?:(?:show|open)(?: me)? (?:my )?(?:client )?memory|client memory)$/i.test(command);
  if (!recall && !show && !request) return null;
  if (!canRead) {
    if (!request?.followUp && !request?.topic && /^(?:what do you know|tell me about)/i.test(command)) return null;
    return { spokenReply: "You don’t have access to this workspace’s client memory.", actions: [] };
  }
  const requested = request?.subject;
  if (request && !requested) {
    return { spokenReply: "Which client do you mean? Please include their full name.", actions: [] };
  }
  if (requested) {
    const matches = clientFacts(memories, requested);
    if (matches.length > 0) {
      if (request.mode === "model") return null;
      const topic = request.topic;
      const relevant = topic ? matches.filter((m) => matchesTopic(m, topic)) : matches;
      if (!relevant.length) return { spokenReply: "I don’t have that detail saved for this client.", actions: [] };
      return { spokenReply: relevant.slice(0, 2).map((m) => m.fact.replace(/([^.!?])$/, "$1.")).join(" "), actions: [] };
    }
    if (memories.some((m) => key(m.clientName).split(" ")[0] === key(requested))) {
      return { spokenReply: "More than one client has that name. What’s their full name?", actions: [] };
    }
    if (request.followUp || request.topic) {
      return { spokenReply: "I couldn’t match a saved client. What’s their full name?", actions: [] };
    }
    if (request.mode === "model") return null;
    // A policy or product may be saved as a general business fact.
    const topic = key(requested).replace(/^(?:our|my|the) /, "");
    const general = memories.filter((m) =>
      key(m.clientName) === "general" && (" " + key(m.fact).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ") + " ").includes(" " + topic + " "),
    );
    if (general.length) return { spokenReply: general.slice(0, 2).map((m) => m.fact).join(" "), actions: [] };
    // A general knowledge question may need the model instead of a client lookup.
    if (/^(?:what do you know|tell me about)/i.test(command)) return null;
    if (memories.length > 0) {
      return { spokenReply: "I couldn’t find a matching fact in my saved memory.", actions: [] };
    }
  }
  if (memories.length === 0) {
    return { spokenReply: "I have no notes yet. Tell me what to remember.", actions: [] };
  }
  return {
    spokenReply: "Here’s your saved memory.",
    actions: [{ type: "set_drawer", drawer: "memory" }],
  };
}

/** Only a direct instruction can create a fact on the local path. */
export function memorySave(message: string): MemoryReply | null {
  const command = stripGreeting(message);
  const fact = command.match(/^remember(?:\s+that)?[,:]?\s+(.+)$/i)?.[1]?.trim();
  if (!fact || fact.includes("?") || /^(?:she|he|they|her|him|his|them|their)\b/i.test(fact) ||
      /^(?:that|this|it|me|when\b.*|what\b.*|how\b.*)[.!]?$/i.test(fact)) return null;
  const client = fact.match(
    /^(?:my\s+client\s+)?([\p{L}\p{M}'’-]+(?:\s+[\p{L}\p{M}'’-]+)?)\s+(?:is|wants|prefers|needs|likes|has|submitted)\b/iu,
  )?.[1];
  const clientName = client && !/^(?:I|we|you|she|he|they|the|our|my|it)\b/i.test(client) ? client : "General";
  return {
    spokenReply: "Noted.",
    actions: [{ type: "memory_action", operation: "remember", clientName, fact, category: "note" }],
  };
}
