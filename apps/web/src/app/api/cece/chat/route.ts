import {
  CECE_RULES_VERSION,
  clampText,
  redactSensitive,
  sanitizeChatHistory,
  selectRelevantFacts,
  TURN_LIMITS,
  type ChatHistoryTurn,
} from "@cecortex/domain";
import { NextResponse } from "next/server";
import type {
  BuyerId,
  CeceAppContextPayload,
  CeceChatTurnResponse,
  CeceClientAction,
} from "../../../../lib/ceceActions";
import {
  chatCostUsdMicros,
  loadAssistantAllowance,
  recordAssistantUsage,
  trialEndedResponse,
} from "../../../../lib/assistantUsage";
import {
  authorizeCeceRequest,
  buildChatContext,
  guardActions,
  resolveWorkspace,
  unknownWorkspaceResponse,
} from "../../../../lib/ceceAccess";
import {
  forgetClientFact,
  listClientMemories,
  rememberClientFact,
  type ClientMemoryCategory,
  type ClientMemoryFact,
  type ClientMemorySource,
} from "../../../../lib/ceceClientMemory";
import { LOOKS, LOOK_IDS, type LookId } from "../../../../lib/ceceLooks";
import { buildCecePrompt } from "../../../../lib/cecePersona";
import { getCeceServerConfig, type TtsProviderPreference } from "../../../../lib/ceceServerConfig";
import { readUserRole, readWorkspaceSettings, voiceChoice } from "../../../../lib/workspaceSettings";
import {
  isPaidFreshClip,
  paidVoiceCostMicros,
  synthesizeCeceSpeech,
  type SynthesizedClip,
} from "../../../../lib/ceceTtsServer";

export const runtime = "nodejs";

interface RawSchemaAction {
  type:
    | "switch_theme"
    | "switch_view"
    | "switch_workspace"
    | "set_palette"
    | "set_look"
    | "set_drawer"
    | "update_pref"
    | "call_action"
    | "lead_action"
    | "browser_action"
    | "memory_action"
    | "show_draft";
  theme: "daylight" | "evening" | null;
  look: LookId | null;
  view: "focus" | "mobile" | null;
  query: string | null;
  palette: "Green and gold" | "Navy and teal" | "Ink and bronze" | "Wine and amber" | null;
  drawer: "settings" | "openai" | "memory" | "none" | null;
  proactiveCalls: boolean | null;
  quietHours: boolean | null;
  urgency: "urgent" | "important" | null;
  muted: boolean | null;
  voice: string | null;
  ttsProvider: "openai" | "elevenlabs" | "voicebox" | "auto" | null;
  callOp: "answer" | "decline" | "ring" | null;
  leadOp: "approve" | "hold" | "show" | "hide" | null;
  buyerId: BuyerId | null;
  browserOp:
    | "open_url"
    | "web_search"
    | "google_maps"
    | "copy_clipboard"
    | "fullscreen"
    | "exit_fullscreen"
    | "reload"
    | null;
  target: string | null;
  memoryOp: "remember" | "forget" | "open_drawer" | null;
  clientName: string | null;
  memoryFact: string | null;
  memoryCategory: ClientMemoryCategory | null;
  draftTo: string | null;
  draftSubject: string | null;
  draftBody: string | null;
}

function normalizeSchemaActions(raw: RawSchemaAction[]): CeceClientAction[] {
  const actions: CeceClientAction[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    switch (item.type) {
      case "switch_theme":
        if (item.theme) actions.push({ type: "switch_theme", theme: item.theme });
        break;
      case "switch_view":
        if (item.view) actions.push({ type: "switch_view", view: item.view });
        break;
      case "switch_workspace":
        actions.push({
          type: "switch_workspace",
          query: item.query ?? undefined,
        });
        break;
      case "set_palette":
        if (item.palette) {
          actions.push({ type: "set_palette", palette: item.palette });
        }
        break;
      case "set_look":
        if (item.look) actions.push({ type: "set_look", look: item.look });
        break;
      case "set_drawer":
        if (item.drawer) {
          actions.push({ type: "set_drawer", drawer: item.drawer });
        }
        break;
      case "update_pref":
        actions.push({
          type: "update_pref",
          proactiveCalls: item.proactiveCalls ?? undefined,
          quietHours: item.quietHours ?? undefined,
          urgency: item.urgency ?? undefined,
          muted: item.muted ?? undefined,
          voice: item.voice ?? undefined,
          ttsProvider: item.ttsProvider ?? undefined,
        });
        break;
      case "call_action":
        if (item.callOp) {
          actions.push({
            type: "call_action",
            operation: item.callOp,
            buyerId: item.buyerId ?? undefined,
          });
        }
        break;
      case "lead_action":
        if (item.leadOp) {
          actions.push({
            type: "lead_action",
            operation: item.leadOp,
            buyerId: item.buyerId ?? undefined,
          });
        }
        break;
      case "browser_action":
        if (item.browserOp) {
          actions.push({
            type: "browser_action",
            operation: item.browserOp,
            target: item.target ?? undefined,
          });
        }
        break;
      case "show_draft":
        if (item.draftBody) {
          actions.push({
            type: "show_draft",
            to: item.draftTo ?? undefined,
            subject: item.draftSubject ?? "",
            body: item.draftBody,
          });
        }
        break;
      case "memory_action":
        if (item.memoryOp) {
          actions.push({
            type: "memory_action",
            operation: item.memoryOp,
            clientName: item.clientName ?? undefined,
            fact: item.memoryFact ?? undefined,
            category: item.memoryCategory ?? undefined,
          });
        }
        break;
    }
  }
  return actions;
}

/**
 * Extracts a completed JSON string value for "spokenReply" from a streaming JSON buffer
 * so TTS synthesis can start in parallel before trailing "actions" finish streaming.
 */
function extractCompletedSpokenReply(partialJson: string): string | null {
  const keyMatch = /"spokenReply"\s*:\s*"/.exec(partialJson);
  if (!keyMatch || keyMatch.index === undefined) return null;
  const start = keyMatch.index + keyMatch[0].length;
  let escaped = false;
  for (let i = start; i < partialJson.length; i++) {
    const ch = partialJson[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      const rawLiteral = partialJson.slice(start - 1, i + 1);
      try {
        const parsed = JSON.parse(rawLiteral) as unknown;
        return typeof parsed === "string" ? parsed : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * The inquiry a request is about: the one whose customer's first name it mentions, else the
 * one on screen. Undefined when the workspace has none, so no action can name a made-up one.
 */
function detectBuyer(lower: string, context: CeceAppContextPayload): BuyerId | undefined {
  const words = new Set(lower.split(/[^\p{L}\p{N}']+/u).filter(Boolean));
  const named = context.leads.find((lead) => words.has(firstNameOf(lead.buyerName).toLowerCase()));
  if (named) return named.id;
  return context.leads.find((lead) => lead.id === context.activeLeadId)?.id ?? context.leads[0]?.id;
}

function resolveKnownSiteUrl(rawTarget: string): string | null {
  const cleaned = rawTarget.trim().toLowerCase();
  const shortcuts: Record<string, string> = {
    youtube: "https://www.youtube.com",
    google: "https://www.google.com",
    gmail: "https://mail.google.com",
    calendar: "https://calendar.google.com",
    "google calendar": "https://calendar.google.com",
    maps: "https://www.google.com/maps",
    "google maps": "https://www.google.com/maps",
    github: "https://github.com/danrave1234/cecortex",
    facebook: "https://www.facebook.com",
    messenger: "https://www.messenger.com",
    chatgpt: "https://chatgpt.com",
    voicebox: "https://voicebox.sh",
    elevenlabs: "https://ui.elevenlabs.io",
    home: "/",
    website: "/",
    pricing: "/#pricing",
    "home page": "/",
  };
  if (shortcuts[cleaned]) return shortcuts[cleaned]!;
  if (rawTarget.trim().startsWith("/")) return rawTarget.trim();
  if (/^https?:\/\//i.test(rawTarget.trim())) return rawTarget.trim();
  if (/^[a-z0-9-]+(\.[a-z]{2,})(\/.*)?$/i.test(cleaned)) {
    return `https://${cleaned}`;
  }
  return null;
}

/** Shapes a fallback reply. Every one keeps the conversation open unless told otherwise. */
function localTurn(
  spokenReply: string,
  actions: CeceClientAction[] = [],
  endConversation = false,
): CeceChatTurnResponse {
  return {
    spokenReply,
    followUpListen: !endConversation,
    endConversation,
    actions,
    provider: "local-fallback",
    model: "local-router",
  };
}

const firstNameOf = (fullName: string): string => fullName.split(" ")[0] ?? fullName;

/** "Carlo", "Carlo and Hannah", "Carlo, Hannah and Marco": a list the way it is said aloud. */
function spokenList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Said when a paid plan has used today's replies; the rules still answer what they can. */
function allowanceTurn(): CeceChatTurnResponse {
  return localTurn(
    "That's today's replies used. I can still change settings, take notes and run through what's waiting.",
  );
}

/**
 * Her replies when no model is configured or the model call fails. They follow the same manner
 * as the model prompt in cecePersona.ts: answer first, short, written for a voice.
 */
function runLocalFallback(
  message: string,
  context: CeceAppContextPayload,
  memories: ClientMemoryFact[],
  history: readonly ChatHistoryTurn[] = [],
): CeceChatTurnResponse {
  return (
    matchLocalIntent(message, context, memories, history) ??
    localTurn("I didn't catch that. Would you say it again?")
  );
}

/**
 * True when a request is simple enough to answer from the rules below without a model:
 * a handful of words and nothing that changes its meaning ("don't send it", "approve it but ...").
 * Skipping the model saves its cost and about a second of waiting on every such turn.
 */
function isPlainRequest(message: string): boolean {
  const words = message.trim().split(/\s+/);
  return words.length <= 7 && !/\b(?:not|don'?t|do not|never|shouldn'?t|instead|but|unless|if|why|how)\b/i.test(message);
}

/** The rules: a reply and its actions when the request matches one, otherwise null. */
function matchLocalIntent(
  message: string,
  context: CeceAppContextPayload,
  memories: ClientMemoryFact[],
  history: readonly ChatHistoryTurn[] = [],
): CeceChatTurnResponse | null {
  const lower = message.trim().toLowerCase();
  const buyer = detectBuyer(lower, context);
  const buyerObj = context.leads.find((l) => l.id === buyer) ?? context.leads[0];
  const waiting = context.leads.filter((l) => l.status !== "approved");
  const lastReply = [...history].reverse().find((turn) => turn.role === "assistant")?.content ?? "";
  const offeredRundown = /\brun through them\b/i.test(lastReply);
  const saidYes = /^(?:yes|yeah|yep|sure|ok|okay|please|go ahead)\b/.test(lower);

  const rememberMatch = message.match(/\bremember(?:\s+that)?\s+(.+)$/i);
  if (rememberMatch?.[1]) {
    const rawFact = rememberMatch[1].trim();
    const clientMatch = rawFact.match(
      /^(?:my\s+client\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:is|wants|prefers|needs|likes|has|submitted)\b/,
    );
    const clientName = clientMatch?.[1] ?? "General";
    return localTurn(
      clientMatch?.[1] ? `Noted. I'll remember that about ${firstNameOf(clientName)}.` : "Noted.",
      [{ type: "memory_action", operation: "remember", clientName, fact: rawFact, category: "note" }],
    );
  }

  if (/\b(what do you remember|what do you know|client memory|show memory|open memory)\b/i.test(lower)) {
    const matched = memories.filter(
      (m) =>
        lower.includes(m.clientName.toLowerCase()) ||
        lower.includes(firstNameOf(m.clientName).toLowerCase()),
    );
    if (matched.length > 0) {
      return localTurn(matched.slice(0, 2).map((m) => `${m.clientName}. ${m.fact}`).join(" "));
    }
    if (memories.length === 0) return localTurn("I have no notes yet. Tell me what to remember.");
    return localTurn(
      `Certainly. ${memories.length} ${memories.length === 1 ? "note" : "notes"}, opening now.`,
      [{ type: "set_drawer", drawer: "memory" }],
    );
  }

  // A rundown of what is waiting, asked for outright or as a yes to her own offer.
  if (
    /\b(rundown|run me through|catch me up|brief me|what'?s waiting|who'?s waiting|what do i have|any (?:new )?inquiries)\b/.test(lower) ||
    (offeredRundown && saidYes)
  ) {
    if (waiting.length === 0) return localTurn("Nothing is waiting on you right now.");
    const items = waiting.map((l) => `${firstNameOf(l.buyerName)} about ${l.property}`);
    const count = waiting.length === 1 ? "One is" : `${waiting.length} are`;
    return localTurn(`${count} waiting: ${spokenList(items)}. Where shall we begin?`);
  }

  if (
    /^(?:hi|hello|hey|hey there|yo|good morning|good afternoon|good evening|can you hear me|are you there|let'?s talk|talk to me)(?:[\s,]+cece)?[!.,?\s]*$/i.test(
      lower,
    ) ||
    /\b(can you hear me|are you listening)\b/.test(lower)
  ) {
    return localTurn(
      waiting.length > 0
        ? `At your service, ${context.firstName}. ${waiting.length} ${waiting.length === 1 ? "inquiry is" : "inquiries are"} waiting. Shall I run through them?`
        : `At your service, ${context.firstName}.`,
    );
  }

  if (/\b(who are you|what can you do|what do you do|help me)\b/.test(lower)) {
    return localTurn(
      `I'm ${context.assistantName}. I keep track of what's waiting, remember your customers, and handle what you approve.`,
    );
  }

  if (/\b(bye|goodbye|see you|stop talking|end conversation|hang up|that'?s all)\b/.test(lower)) {
    return localTurn("Very good. I'm here when you need me.", [], true);
  }

  if (/\b(dark mode|evening mode|lights off|night mode|dark theme)\b/.test(lower)) {
    return localTurn("Evening mode, as you wish.", [{ type: "switch_theme", theme: "evening" }]);
  }
  if (/\b(light mode|daylight|lights on|bright mode|light theme)\b/.test(lower)) {
    return localTurn("Daylight, as you wish.", [{ type: "switch_theme", theme: "daylight" }]);
  }
  if (/\b(mobile view|phone view|show mobile|switch to mobile)\b/.test(lower)) {
    return localTurn("The phone view.", [{ type: "switch_view", view: "mobile" }]);
  }
  if (/\b(focus mode|web view|desktop view|hide mobile)\b/.test(lower)) {
    return localTurn("The desk view.", [{ type: "switch_view", view: "focus" }]);
  }

  // "Change your look to halo", "use the visor look".
  if (/\b(look|appearance|style)\b/.test(lower)) {
    const wanted = LOOKS.find((l) => new RegExp(`\\b${l.id}\\b`).test(lower));
    if (wanted) return localTurn(`Done. ${wanted.name} it is.`, [{ type: "set_look", look: wanted.id }]);
  }

  const mapsMatch = lower.match(/\b(?:maps?|directions?|locate|find on map)\s+(?:for|to|of)?\s*(.+)$/i);
  if (mapsMatch?.[1]) {
    const place = mapsMatch[1].trim();
    return localTurn(`Opening maps for ${place}.`, [
      { type: "browser_action", operation: "google_maps", target: place },
    ]);
  }

  // "Open a draft email" asks her to write something, not to visit a site: the model handles it.
  const aboutWriting = /\b(?:e-?mails?|drafts?|messages?|letters?|replies|reply|write|compose)\b/i.test(lower);
  const openMatch = aboutWriting ? null : lower.match(/\b(?:open|go to|launch|visit)\s+(.+)$/i);
  if (openMatch?.[1]) {
    const rawSite = openMatch[1].replace(/[.!?]+$/, "").trim();
    const url = resolveKnownSiteUrl(rawSite);
    return localTurn(url ? `Opening ${rawSite}.` : `Searching for ${rawSite}.`, [
      url
        ? { type: "browser_action", operation: "open_url", target: url }
        : { type: "browser_action", operation: "web_search", target: rawSite },
    ]);
  }

  if (/\b(hold|not now|later|wait on|park)\b/.test(lower) && buyerObj) {
    return localTurn(`Very good. ${firstNameOf(buyerObj.buyerName)} is on hold.`, [
      { type: "lead_action", operation: "hold", buyerId: buyer },
    ]);
  }

  // Approving reaches a customer, so a bare "yes" only counts as an answer to her own question.
  // "Don't send it" contains "send". With no model to read the sentence, a negation means leave it alone.
  const negated = /\b(?:not|don'?t|never|shouldn'?t|wait)\b/.test(lower);
  const askedToApprove = !negated && /\b(approve|send|confirm|lock|book|go ahead)\b/.test(lower);
  const answeredHerQuestion = saidYes && lastReply.trim().endsWith("?") && !offeredRundown;
  if ((askedToApprove || answeredHerQuestion) && buyerObj) {
    return localTurn(
      `Done. ${firstNameOf(buyerObj.buyerName)} has the confirmation.`,
      [{ type: "lead_action", operation: "approve", buyerId: buyer }],
    );
  }

  return null;
}

const RESPONSE_JSON_SCHEMA = {
  name: "cece_assistant_turn",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["spokenReply", "endConversation", "actions"],
    properties: {
      spokenReply: {
        type: "string",
        description:
          "What she says aloud: one or two short spoken sentences, answer first. No markdown, lists, emoji, symbols, dashes or abbreviations.",
      },
      endConversation: {
        type: "boolean",
        description:
          "True ONLY when the user explicitly says goodbye, stop talking, hang up, or thanks/that's all. False for all normal conversation and app/browser actions.",
      },
      actions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "type",
            "theme",
            "look",
            "view",
            "query",
            "palette",
            "drawer",
            "proactiveCalls",
            "quietHours",
            "urgency",
            "muted",
            "voice",
            "ttsProvider",
            "callOp",
            "leadOp",
            "buyerId",
            "browserOp",
            "target",
            "memoryOp",
            "clientName",
            "memoryFact",
            "memoryCategory",
            "draftTo",
            "draftSubject",
            "draftBody",
          ],
          properties: {
            type: {
              type: "string",
              enum: [
                "switch_theme",
                "switch_view",
                "switch_workspace",
                "set_palette",
                "set_look",
                "set_drawer",
                "update_pref",
                "call_action",
                "lead_action",
                "browser_action",
                "memory_action",
                "show_draft",
              ],
            },
            theme: { type: ["string", "null"], enum: ["daylight", "evening", null] },
            look: { type: ["string", "null"], enum: [...LOOK_IDS, null] },
            view: { type: ["string", "null"], enum: ["focus", "mobile", null] },
            query: { type: ["string", "null"] },
            palette: {
              type: ["string", "null"],
              enum: ["Green and gold", "Navy and teal", "Ink and bronze", "Wine and amber", null],
            },
            drawer: {
              type: ["string", "null"],
              enum: ["settings", "openai", "memory", "none", null],
            },
            proactiveCalls: { type: ["boolean", "null"] },
            quietHours: { type: ["boolean", "null"] },
            urgency: {
              type: ["string", "null"],
              enum: ["urgent", "important", null],
            },
            muted: { type: ["boolean", "null"] },
            voice: { type: ["string", "null"] },
            ttsProvider: {
              type: ["string", "null"],
              enum: ["openai", "elevenlabs", "voicebox", "auto", null],
            },
            callOp: {
              type: ["string", "null"],
              enum: ["answer", "decline", "ring", null],
            },
            leadOp: {
              type: ["string", "null"],
              enum: ["approve", "hold", "show", "hide", null],
            },
            buyerId: {
              // An id from the inquiries block; any other id is dropped by guardActions.
              type: ["string", "null"],
            },
            browserOp: {
              type: ["string", "null"],
              enum: [
                "open_url",
                "web_search",
                "google_maps",
                "copy_clipboard",
                "fullscreen",
                "exit_fullscreen",
                "reload",
                null,
              ],
            },
            target: { type: ["string", "null"] },
            memoryOp: {
              type: ["string", "null"],
              enum: ["remember", "forget", "open_drawer", null],
            },
            clientName: { type: ["string", "null"] },
            memoryFact: { type: ["string", "null"] },
            memoryCategory: {
              type: ["string", "null"],
              enum: ["preference", "budget", "property", "timeline", "note", null],
            },
            draftTo: { type: ["string", "null"] },
            draftSubject: { type: ["string", "null"] },
            draftBody: { type: ["string", "null"] },
          },
        },
      },
    },
  },
};

/** Which engine and voice speak a reply; unset fields fall back to the server's own. */
type SpeechChoice = { provider?: TtsProviderPreference; voice?: string };

async function attachAudio(
  turn: CeceChatTurnResponse,
  includeAudio: boolean,
  pendingTts: Promise<SynthesizedClip | null> | null,
  allowPaidVoice: boolean,
  onPaidClip: (clip: SynthesizedClip, text: string) => void,
  speech: SpeechChoice,
): Promise<CeceChatTurnResponse> {
  if (!includeAudio || !turn.spokenReply) return turn;
  const clip = pendingTts
    ? await pendingTts
    : await synthesizeCeceSpeech(turn.spokenReply, { allowPaid: allowPaidVoice, ...speech });
  if (!clip) return turn;
  if (isPaidFreshClip(clip)) onPaidClip(clip, turn.spokenReply);
  return {
    ...turn,
    audioBase64: Buffer.from(clip.buffer).toString("base64"),
    audioMime: clip.contentType,
    voiceProvider: clip.provider,
  };
}

/**
 * Saves or forgets what a turn's actions ask for. `source` records who worded the fact: the
 * user's own words (the rules) or the model's paraphrase of them.
 */
async function applyServerMemoryActions(
  tenantId: string,
  actions: CeceClientAction[],
  source: ClientMemorySource,
): Promise<ClientMemoryFact[]> {
  for (const action of actions) {
    if (action.type !== "memory_action") continue;
    if (action.operation === "remember" && action.fact && action.fact.trim()) {
      await rememberClientFact({
        tenantId,
        clientName: action.clientName,
        fact: redactSensitive(action.fact).redacted,
        category: action.category,
        source,
      });
    } else if (action.operation === "forget") {
      await forgetClientFact({
        tenantId,
        clientName: action.clientName,
        query: action.fact,
      });
    }
  }
  return listClientMemories(tenantId);
}

/** The usage block OpenAI sends in the final stream chunk when `include_usage` is set. */
interface OpenAiStreamUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

/**
 * One line per model turn with the provider's own token counts, the cached share and how much
 * memory was sent, so the effect of the rules cache and fact selection can be read from logs.
 */
function logTurnUsage(
  tenantId: string,
  model: string,
  usage: OpenAiStreamUsage | null,
  factsSent: number,
  factsStored: number,
): void {
  console.info(
    "[cece-chat] usage",
    JSON.stringify({
      tenantId,
      model,
      rulesVersion: CECE_RULES_VERSION,
      inputTokens: usage?.prompt_tokens ?? null,
      cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
      outputTokens: usage?.completion_tokens ?? null,
      factsSent,
      factsStored,
    }),
  );
}

export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "chat");
  if (!access.ok) return access.response;

  let raw: Record<string, unknown>;
  try {
    const parsed = (await request.json()) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    raw = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const rawContext = (typeof raw.context === "object" && raw.context !== null ? raw.context : {}) as Record<
    string,
    unknown
  >;
  // The workspace must be one this server holds. Its memory is the only memory this turn can read or write.
  const workspace = await resolveWorkspace(rawContext.tenantId, access);
  if (!workspace) return unknownWorkspaceResponse();
  const tenantId = workspace.tenantId;
  // Who she is talking to comes from the account, not from what the page sends.
  const accountFirstName = access.user.fullName.trim().split(/\s+/)[0] ?? "";
  const context = { ...buildChatContext(rawContext, workspace), ...(accountFirstName ? { firstName: accountFirstName } : {}) };

  // The client censors private details first. This repeats it, so nothing reaches the model or memory if a client does not.
  const message = redactSensitive(clampText(raw.message, TURN_LIMITS.messageChars)).redacted;
  if (!message) {
    return NextResponse.json({ error: "Missing message." }, { status: 400 });
  }
  const history = sanitizeChatHistory(raw.history).map((turn) => ({
    ...turn,
    content: redactSensitive(turn.content).redacted,
  }));

  const includeAudio = raw.includeAudio === true;
  const cfg = getCeceServerConfig();
  const [memories, allowance, settings, userRole] = await Promise.all([
    listClientMemories(tenantId),
    loadAssistantAllowance(workspace, access),
    readWorkspaceSettings(tenantId),
    readUserRole(access.user.userId),
  ]);
  const userId = access.user.userId;
  if (allowance.locked) return trialEndedResponse();
  // The workspace's own voice wins; without one, the plan's voice (the trial's ElevenLabs), unless
  // the server was told to use one engine for everything.
  const chosenVoice = voiceChoice(settings);
  const speech = chosenVoice ?? {
    provider: cfg.ttsProviderChosen ? undefined : (allowance.preferredVoice ?? undefined),
    voice: undefined,
  };
  // An admin may give a workspace its own model; otherwise the server's default.
  const chatModel = settings.chatModel ?? cfg.openAiModel;

  /** Charges a paid spoken reply to the workspace. */
  const chargeVoice = (clip: SynthesizedClip, text: string) => {
    void recordAssistantUsage(workspace, userId, {
      category: "tts_characters",
      provider: clip.provider,
      quantity: text.length,
      estimatedCostUsdMicros: paidVoiceCostMicros(clip.provider, text.length),
      source: "web_voice",
    });
  };

  /** Answers from the rules, with the same action checks as a model turn. */
  const replyLocally = async (turn: CeceChatTurnResponse) => {
    const actions = guardActions(turn.actions, context);
    const updatedMemories = await applyServerMemoryActions(tenantId, actions, "user_said");
    return NextResponse.json(
      await attachAudio(
        { ...turn, actions, memories: updatedMemories, repliesLeft: allowance.modelRepliesLeft },
        includeAudio,
        null,
        allowance.paidVoice,
        chargeVoice,
        speech,
      ),
    );
  };

  // Rules first: a plain request that a rule answers never reaches the model.
  const quick = cfg.openAiApiKey && isPlainRequest(message)
    ? matchLocalIntent(message, context, memories, history)
    : null;
  if (!cfg.openAiApiKey || quick) {
    return replyLocally(quick ?? runLocalFallback(message, context, memories, history));
  }
  // Past the workspace's allowance only the rules answer; they cost nothing.
  if (!allowance.modelReplies) {
    return replyLocally(matchLocalIntent(message, context, memories, history) ?? allowanceTurn());
  }

  // Only the facts this message needs are sent; the rest stay in memory (docs/CONTEXT_MEMORY.md section 5).
  const activeLead = context.leads.find((l) => l.id === context.activeLeadId);
  const selectedFacts = selectRelevantFacts(memories, {
    query: message,
    focusNames: activeLead ? [activeLead.buyerName] : [],
  });
  const prompt = buildCecePrompt(context, selectedFacts, {
    userFullName: access.user.fullName,
    userRole,
    businessProfile: settings.businessProfile,
    assistantPurpose: settings.assistantPurpose,
  });

  // Stable prefix first so the provider's prompt cache can reuse it across turns.
  const messages = [
    { role: "system", content: prompt.stablePrefix },
    { role: "system", content: prompt.turnContext },
    ...history,
    { role: "user", content: message },
  ];

  const isReasoningModel = /^(gpt-[56]|o[1-9])/i.test(chatModel);
  const openAiBody: Record<string, unknown> = {
    model: chatModel,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    response_format: {
      type: "json_schema",
      json_schema: RESPONSE_JSON_SCHEMA,
    },
  };
  if (isReasoningModel) {
    openAiBody.reasoning_effort = "low";
  } else {
    openAiBody.temperature = 0.45;
  }

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.openAiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(openAiBody),
      signal: AbortSignal.timeout(18000),
    });

    if (!res.ok || !res.body) {
      const errDetail = await res.text().catch(() => "");
      console.error("[cece-chat] OpenAI HTTP", res.status, errDetail.slice(0, 300));
      return replyLocally(runLocalFallback(message, context, memories, history));
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";
    let fullJson = "";
    let pendingTts: Promise<SynthesizedClip | null> | null = null;
    let startedTtsForText: string | null = null;
    let reportedUsage: OpenAiStreamUsage | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const lines = sseBuffer.split("\n");
      sseBuffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const chunk = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
            usage?: OpenAiStreamUsage | null;
          };
          if (chunk.usage) reportedUsage = chunk.usage;
          const delta = chunk.choices?.[0]?.delta?.content;
          if (delta) {
            fullJson += delta;
            // Overlap TTS generation with trailing actions JSON tokens!
            if (includeAudio && !pendingTts) {
              const earlyReply = extractCompletedSpokenReply(fullJson);
              if (earlyReply && earlyReply.trim().length > 0) {
                startedTtsForText = earlyReply.trim();
                pendingTts = synthesizeCeceSpeech(startedTtsForText, {
                  allowPaid: allowance.paidVoice,
                  ...speech,
                }).catch(
                  () => null,
                );
              }
            }
          }
        } catch {
          // Ignore incomplete SSE line
        }
      }
    }

    logTurnUsage(tenantId, chatModel, reportedUsage, selectedFacts.length, memories.length);
    // Counted whether or not the reply parses: the provider has already charged for it.
    const inputTokens = reportedUsage?.prompt_tokens ?? 0;
    const outputTokens = reportedUsage?.completion_tokens ?? 0;
    void recordAssistantUsage(workspace, userId, {
      category: "ai_tokens",
      provider: "openai",
      model: chatModel,
      quantity: inputTokens + outputTokens,
      inputTokens,
      outputTokens,
      estimatedCostUsdMicros: chatCostUsdMicros(chatModel, inputTokens, outputTokens),
      source: "web_chat",
    });

    if (!fullJson.trim()) {
      return replyLocally(runLocalFallback(message, context, memories, history));
    }

    const parsed = JSON.parse(fullJson) as {
      spokenReply?: unknown;
      endConversation?: unknown;
      actions?: unknown;
    };

    const spokenReply = clampText(parsed.spokenReply, TURN_LIMITS.speechChars) || "Done.";
    const endConversation = parsed.endConversation === true;
    const actions = guardActions(
      normalizeSchemaActions(Array.isArray(parsed.actions) ? (parsed.actions as RawSchemaAction[]) : []),
      context,
    );
    const updatedMemories = await applyServerMemoryActions(tenantId, actions, "assistant_inferred");
    const isRingOnly = actions.some(
      (a) => a.type === "call_action" && a.operation === "ring",
    );

    const turn: CeceChatTurnResponse = {
      spokenReply,
      followUpListen: !endConversation,
      endConversation,
      actions,
      provider: "openai",
      model: chatModel,
      memories: updatedMemories,
      repliesLeft: allowance.modelRepliesLeft === null ? null : Math.max(0, allowance.modelRepliesLeft - 1),
    };

    const matchingPending =
      !isRingOnly && startedTtsForText === spokenReply ? pendingTts : null;

    return NextResponse.json(
      await attachAudio(
        turn,
        includeAudio && !isRingOnly,
        matchingPending,
        allowance.paidVoice,
        chargeVoice,
        speech,
      ),
    );
  } catch {
    return replyLocally(runLocalFallback(message, context, memories, history));
  }
}
