import {
  CECE_RULES_VERSION,
  clampText,
  matchQuickReply,
  redactSensitive,
  sanitizeChatHistory,
  selectRelevantFacts,
  TURN_LIMITS,
} from "@cecortex/domain";
import { NextResponse } from "next/server";
import type {
  CeceAppContextPayload,
  CeceChatTurnResponse,
  CeceClientAction,
  DraftKind,
} from "../../../../lib/ceceActions";
import { googleSetupMissing, googleStatus, privateOpenAiKey } from "../../../../lib/connections/google";
import { facebookSetupMissing, facebookStatus } from "../../../../lib/connections/facebook";
import { FACEBOOK_TOOLS, isFacebookTool, runFacebookTool } from "../../../../lib/connections/facebookTools";
import { GOOGLE_TOOLS, MAX_TOOL_ROUNDS, runGoogleTool, type ToolCall } from "../../../../lib/connections/googleTools";
import { isTimeZone } from "../../../../lib/connections/routes";
import { AutoActions, isTrustedRecipient, readAutoActions } from "../../../../lib/autoActions";
import { readLinkedPages } from "../../../../lib/pageReader";
import { createNote, listNotes, type WorkspaceNote } from "../../../../lib/workspaceNotes";
import {
  chatCostUsdMicros,
  loadAssistantAllowance,
  recordUsageAfterResponse,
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
    | "set_palette"
    | "set_look"
    | "set_drawer"
    | "update_pref"
    | "browser_action"
    | "memory_action"
    | "show_draft"
    | "show_answer"
    | "save_note"
    | "close_cards"
    | "propose_event"
    | "send_email"
    | "cancel_pending";
  theme: "daylight" | "evening" | null;
  look: LookId | null;
  palette: "Green and gold" | "Navy and teal" | "Ink and bronze" | "Wine and amber" | null;
  drawer: "settings" | "voice" | "memory" | "notes" | "connections" | "none" | null;
  proactiveCalls: boolean | null;
  quietHours: boolean | null;
  urgency: "urgent" | "important" | null;
  muted: boolean | null;
  voice: string | null;
  ttsProvider: "elevenlabs" | "edge" | null;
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
  draftKind: DraftKind | null;
  draftTo: string | null;
  draftSubject: string | null;
  draftBody: string | null;
  answerTitle: string | null;
  answerBody: string | null;
  noteTitle: string | null;
  noteBody: string | null;
  closeWhich: "all" | "made" | "did" | null;
  eventTitle: string | null;
  eventStart: string | null;
  eventEnd: string | null;
  eventLocation: string | null;
  eventAttendees: string | null;
  eventDetails: string | null;
}

function normalizeSchemaActions(raw: RawSchemaAction[], timeZone = "UTC"): CeceClientAction[] {
  const actions: CeceClientAction[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    switch (item.type) {
      case "switch_theme":
        if (item.theme) actions.push({ type: "switch_theme", theme: item.theme });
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
            kind: item.draftKind ?? "email",
            to: item.draftTo ?? undefined,
            subject: item.draftSubject ?? "",
            body: item.draftBody,
          });
        }
        break;
      case "show_answer":
        if (item.answerBody) {
          actions.push({ type: "show_answer", title: item.answerTitle ?? "", body: item.answerBody });
        }
        break;
      case "save_note":
        if (item.noteBody || item.noteTitle) {
          actions.push({ type: "save_note", title: item.noteTitle ?? "", body: item.noteBody ?? "" });
        }
        break;
      case "show_answer":
        if (item.answerBody) {
          actions.push({ type: "show_answer", title: item.answerTitle ?? "", body: item.answerBody });
        }
        break;
      case "save_note":
        if (item.noteBody || item.noteTitle) {
          actions.push({ type: "save_note", title: item.noteTitle ?? "", body: item.noteBody ?? "" });
        }
        break;
      case "close_cards":
        actions.push({ type: "close_cards", which: item.closeWhich ?? "all" });
        break;
      case "send_email":
        if (item.draftTo && item.draftBody) {
          actions.push({ type: "send_email", to: item.draftTo, subject: item.draftSubject ?? "", body: item.draftBody });
        }
        break;
      case "cancel_pending":
        actions.push({ type: "cancel_pending" });
        break;
      case "propose_event":
        if (item.eventTitle && item.eventStart && item.eventEnd) {
          actions.push({
            type: "propose_event",
            title: item.eventTitle,
            start: item.eventStart,
            end: item.eventEnd,
            timeZone,
            location: item.eventLocation ?? undefined,
            attendees: (item.eventAttendees ?? "").split(/[,;\s]+/).filter(Boolean),
            description: item.eventDetails ?? undefined,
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
    github: "https://github.com",
    facebook: "https://www.facebook.com",
    messenger: "https://www.messenger.com",
    chatgpt: "https://chatgpt.com",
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

/** "Stop", "cancel", "never mind", "don't send it": the person wants whatever is under way stopped. */
function isCancelRequest(message: string): boolean {
  return /^(?:hey\s+cece[,\s]+)?(?:please\s+)?(?:stop(?: it)?|cancel(?: it| that| the email| sending)?|wait|undo|hold on|never ?mind|forget it|don'?t send(?: it)?|do not send(?: it)?)[.!]?$/i.test(
    message.trim(),
  );
}

/**
 * Stops every countdown on the cards (an email about to send, an event about to be added) and
 * ends the talk, as "stop" always has.
 */
function cancelTurn(): CeceChatTurnResponse {
  return localTurn("Stopped.", [{ type: "cancel_pending" }], true);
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

/** Said when the AI model cannot be used (no credits, or they could not be read); the rules still answer what they can. */
function allowanceTurn(): CeceChatTurnResponse {
  return localTurn(
    "I can't reach the AI right now. I can still change settings and take notes.",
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
): CeceChatTurnResponse {
  return (
    matchLocalIntent(message, context, memories) ??
    localTurn("I didn't catch that. Would you say it again?")
  );
}

/**
 * True when a request is simple enough to answer from the rules below without a model:
 * a handful of words and nothing that changes its meaning ("don't open it", "dark mode but ...").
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
): CeceChatTurnResponse | null {
  const lower = message.trim().toLowerCase();

  // "Stop", "cancel", "don't send": stops every countdown at once, with no model in the way.
  if (isCancelRequest(message)) return cancelTurn();

  // "Close those", "clear the screen": tidying the cards beside her needs no model.
  if (
    /^(?:hey\s+cece[,\s]+)?(?:please\s+)?(?:close|clear|dismiss|hide)\s+(?:all\s+)?(?:of\s+)?(?:the\s+|those\s+|these\s+|them|it|that|everything|my\s+)?(?:cards?|pop-?\s?ups?|panels?|screen|windows?)?\s*(?:please)?[.!]?$/i.test(
      message.trim(),
    )
  ) {
    return localTurn("Done.", [{ type: "close_cards", which: "all" }]);
  }

  // "Note this down: call the printer on Friday" works without the model, so it costs nothing.
  const noteMatch = message.match(
    /^(?:hey\s+cece[,\s]+)?(?:please\s+)?(?:note(?:\s+(?:this|that|it))?\s+down|take\s+a\s+note|make\s+a\s+note|write\s+(?:this|that)\s+down)\s*[:,-]?\s+(.{3,})$/i,
  );
  if (noteMatch?.[1]) {
    const body = noteMatch[1].trim();
    return localTurn("Noted.", [{ type: "save_note", title: body.split(/[.!?\n]/)[0]!.slice(0, 60), body }]);
  }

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

  // No channel delivers inquiries yet, so nothing is ever waiting.
  if (/\b(rundown|run me through|catch me up|brief me|what'?s waiting|who'?s waiting|what do i have|any (?:new )?inquiries)\b/.test(lower)) {
    return localTurn("Nothing is waiting on you right now.");
  }

  if (
    /^(?:hi|hello|hey|hey there|yo|good morning|good afternoon|good evening|can you hear me|are you there|let'?s talk|talk to me)(?:[\s,]+cece)?[!.,?\s]*$/i.test(
      lower,
    ) ||
    /\b(can you hear me|are you listening)\b/.test(lower)
  ) {
    return localTurn(`At your service, ${context.firstName}.`);
  }

  if (/\b(who are you|what can you do|what do you do|help me)\b/.test(lower)) {
    return localTurn(
      `I'm ${context.assistantName}. I remember your customers, draft your messages and run the app for you.`,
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
          "What she says aloud: one or two short spoken sentences, at most about sixty words, answer first. No markdown, lists, emoji, symbols, dashes or abbreviations. Anything longer goes in a show_answer or show_draft action.",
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
            "palette",
            "drawer",
            "proactiveCalls",
            "quietHours",
            "urgency",
            "muted",
            "voice",
            "ttsProvider",
            "browserOp",
            "target",
            "memoryOp",
            "clientName",
            "memoryFact",
            "memoryCategory",
            "draftKind",
            "draftTo",
            "draftSubject",
            "draftBody",
            "answerTitle",
            "answerBody",
            "noteTitle",
            "noteBody",
            "closeWhich",
            "eventTitle",
            "eventStart",
            "eventEnd",
            "eventLocation",
            "eventAttendees",
            "eventDetails",
          ],
          properties: {
            type: {
              type: "string",
              enum: [
                "switch_theme",
                "set_palette",
                "set_look",
                "set_drawer",
                "update_pref",
                "browser_action",
                "memory_action",
                "show_draft",
                "show_answer",
                "save_note",
                "close_cards",
                "propose_event",
                "send_email",
                "cancel_pending",
              ],
            },
            theme: { type: ["string", "null"], enum: ["daylight", "evening", null] },
            look: { type: ["string", "null"], enum: [...LOOK_IDS, null] },
            palette: {
              type: ["string", "null"],
              enum: ["Green and gold", "Navy and teal", "Ink and bronze", "Wine and amber", null],
            },
            drawer: {
              type: ["string", "null"],
              enum: ["settings", "voice", "memory", "notes", "connections", "none", null],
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
              enum: ["elevenlabs", "edge", null],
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
              enum: ["preference", "budget", "product", "timeline", "note", null],
            },
            draftKind: { type: ["string", "null"], enum: ["email", "message", "post", "document", null] },
            draftTo: { type: ["string", "null"] },
            draftSubject: { type: ["string", "null"] },
            draftBody: { type: ["string", "null"] },
            answerTitle: { type: ["string", "null"] },
            answerBody: { type: ["string", "null"] },
            noteTitle: { type: ["string", "null"] },
            noteBody: { type: ["string", "null"] },
            closeWhich: { type: ["string", "null"], enum: ["all", "made", "did", null] },
            eventTitle: { type: ["string", "null"] },
            eventStart: { type: ["string", "null"] },
            eventEnd: { type: ["string", "null"] },
            eventLocation: { type: ["string", "null"] },
            eventAttendees: { type: ["string", "null"] },
            eventDetails: { type: ["string", "null"] },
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

/**
 * Saves the notes a turn's actions ask for and marks each action with the saved note's id, or as
 * failed, so the card beside her says truthfully whether it was saved.
 */
async function applyNoteActions(
  tenantId: string,
  userId: string,
  actions: CeceClientAction[],
): Promise<CeceClientAction[]> {
  const result: CeceClientAction[] = [];
  for (const action of actions) {
    if (action.type !== "save_note") {
      result.push(action);
      continue;
    }
    try {
      const note = await createNote({ tenantId, userId, title: action.title, body: action.body, source: "assistant" });
      result.push(note ? { ...action, title: note.title, body: note.body, noteId: note.id } : { ...action, failed: true });
    } catch (error) {
      console.error("[chat] note not saved", error instanceof Error ? error.message : error);
      result.push({ ...action, failed: true });
    }
  }
  return result;
}

/**
 * Her spoken reply, cut at the end of a sentence when it runs past the limit, so she never stops
 * mid-word. Anything longer belongs in a written card.
 */
function speakable(text: unknown): string {
  const full = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  if (full.length <= TURN_LIMITS.speechChars) return full;
  const cut = full.slice(0, TURN_LIMITS.speechChars);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return end > TURN_LIMITS.speechChars / 3 ? cut.slice(0, end + 1) : clampText(full, TURN_LIMITS.speechChars);
}

/**
 * Marks which actions may run without a press. Only what the person turned on, only with Google
 * connected, never when the turn read outside content that could have asked for it, and an
 * email only to an address that came from the person themself.
 */
function decideAutoActions(
  actions: CeceClientAction[],
  ctx: { googleOn: boolean; choice: AutoActions; readOutside: boolean; trustedText: string[] },
): CeceClientAction[] {
  const allowed = ctx.googleOn && !ctx.readOutside;
  return actions.map((a) => {
    if (a.type === "send_email") {
      return { ...a, auto: allowed && ctx.choice.sendEmail && isTrustedRecipient(a.to, ctx.trustedText) };
    }
    if (a.type === "propose_event") return { ...a, auto: allowed && ctx.choice.addEvent };
    if (a.type === "show_draft" && a.kind === "email") return { ...a, autoSave: allowed && ctx.choice.saveDraft };
    return a;
  });
}

/** The user's date and time with their offset, e.g. "Thursday 10 December 2026 at 09:40, Asia/Manila (UTC+08:00)". */
function localNow(timeZone: string): string {
  const now = new Date();
  const when = now.toLocaleString("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const offset =
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(now)
      .find((p) => p.type === "timeZoneName")
      ?.value.replace("GMT", "UTC") || "UTC";
  return `${when}, ${timeZone} (${offset === "UTC" ? "UTC+00:00" : offset})`;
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
  // The person's own time zone, so "tomorrow at three" means their tomorrow.
  const timeZone = isTimeZone(raw.timeZone) ? raw.timeZone : "Asia/Manila";
  const [memories, allowance, settings, userRole, recentNotes, pages, google, facebook, autoActions] = await Promise.all([
    listClientMemories(tenantId),
    loadAssistantAllowance(workspace, access),
    readWorkspaceSettings(tenantId),
    readUserRole(access.user.userId),
    // Notes help her answer "what did I note"; without them she still works.
    listNotes(tenantId, 12).catch((): WorkspaceNote[] => []),
    // Links in the message are read before she answers, so she can answer from the page.
    readLinkedPages(message),
    // Their Google account, when connected and the server is set up for it.
    googleSetupMissing().length === 0
      ? googleStatus(access.user.userId, tenantId).catch(() => null)
      : Promise.resolve(null),
    // Their Facebook Pages, likewise.
    facebookSetupMissing().length === 0
      ? facebookStatus(access.user.userId, tenantId).catch(() => null)
      : Promise.resolve(null),
    // What they let her do without a press.
    readAutoActions(access.user.userId),
  ]);
  const googleOn = google?.connected === true && google.status === "active";
  const facebookOn = facebook?.connected === true && facebook.status === "active" && facebook.pages.length > 0;
  const connectedTools = [...(googleOn ? GOOGLE_TOOLS : []), ...(facebookOn ? FACEBOOK_TOOLS : [])];
  // Every page she tried shows as a card, read or not, so the user sees what she looked at.
  const pageActions: CeceClientAction[] = pages.map((p) =>
    p.ok
      ? { type: "read_page", url: p.url, ok: true, title: p.title }
      : { type: "read_page", url: p.url, ok: false, reason: p.reason },
  );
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
    recordUsageAfterResponse(workspace, userId, {
      category: "tts_characters",
      provider: clip.provider,
      quantity: text.length,
      estimatedCostUsdMicros: paidVoiceCostMicros(clip.provider, text.length),
      source: "web_voice",
    });
  };

  /** Answers from the rules, with the same action checks as a model turn. */
  const replyLocally = async (turn: CeceChatTurnResponse) => {
    const actions = [...pageActions, ...(await applyNoteActions(tenantId, userId, guardActions(turn.actions)))];
    const updatedMemories = await applyServerMemoryActions(tenantId, actions, "user_said");
    return NextResponse.json(
      await attachAudio(
        { ...turn, actions, memories: updatedMemories },
        includeAudio,
        null,
        allowance.paidVoice,
        chargeVoice,
        speech,
      ),
    );
  };
  // "Stop" and "cancel" come first: besides ending the talk they must stop any card counting down
  // to send an email or add an event, which the quick reply alone would leave running.
  if (isCancelRequest(message)) return replyLocally(cancelTurn());
  // Thanks, "okay" and simple app controls need no model: a reply would cost about 2,600
  // input tokens and a longer spoken line. Out of credits, they still work.
  const quickReply = matchQuickReply(message, { history, firstName: context.firstName });
  if (quickReply) {
    return replyLocally(localTurn(quickReply.spokenReply, quickReply.actions, quickReply.endConversation));
  }

  // Rules first: a plain request that a rule answers never reaches the model. A message with a
  // link goes to the model, which has the page.
  const quick = cfg.openAiApiKey && pages.length === 0 && isPlainRequest(message)
    ? matchLocalIntent(message, context, memories)
    : null;
  if (!cfg.openAiApiKey || quick) {
    return replyLocally(quick ?? runLocalFallback(message, context, memories));
  }
  // Past the workspace's allowance only the rules answer; they cost nothing.
  if (!allowance.modelReplies) {
    return replyLocally(matchLocalIntent(message, context, memories) ?? allowanceTurn());
  }

  // Only the facts this message needs are sent; the rest stay in memory (docs/CONTEXT_MEMORY.md section 5).
  const selectedFacts = selectRelevantFacts(memories, { query: message });
  const prompt = buildCecePrompt(context, selectedFacts, {
    userFullName: access.user.fullName,
    userRole,
    businessProfile: settings.businessProfile,
    assistantPurpose: settings.assistantPurpose,
  }, { notes: recentNotes, pages, now: localNow(timeZone), google: googleOn ? { email: google?.email ?? null, autoSend: autoActions.sendEmail, autoEvent: autoActions.addEvent } : null, facebook: facebookOn ? { pages: facebook!.pages.map((p) => p.name) } : null });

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

  // A voice clip started early, while the reply was still streaming. Declared out here so the
  // error path can still charge it: it was made, so it was paid for.
  let pendingTts: Promise<SynthesizedClip | null> | null = null;
  let startedTtsForText: string | null = null;
  const chargeUnusedClip = async () => {
    const clip = pendingTts ? await pendingTts.catch(() => null) : null;
    if (clip && startedTtsForText && isPaidFreshClip(clip)) chargeVoice(clip, startedTtsForText);
  };
  // Someone with Google connected may have their calendar or email in this conversation, so every
  // one of their turns goes to the OpenAI project that does not share traffic (see connections/google.ts).
  const openAiKey = googleOn || facebookOn ? privateOpenAiKey() : cfg.openAiApiKey;
  const toolCards: CeceClientAction[] = [];
  let emailWasRead = false;
  try {
    if (!openAiKey) return replyLocally(runLocalFallback(message, context, memories));
    const conversation: Array<Record<string, unknown>> = [...messages];
    let fullJson = "";
    const reportedUsage: Required<Pick<OpenAiStreamUsage, "prompt_tokens" | "completion_tokens">> & {
      prompt_tokens_details: { cached_tokens: number };
    } = { prompt_tokens: 0, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 0 } };

    // Each round streams. A round that asks for tools runs them and goes again; the round that
    // answers is the reply. The last round offers no tools, so a turn always ends.
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const body: Record<string, unknown> = { ...openAiBody, messages: conversation };
      if (connectedTools.length > 0 && round < MAX_TOOL_ROUNDS) {
        body.tools = connectedTools;
        // Chat Completions refuses function tools together with a reasoning effort on GPT-5 models.
        if (isReasoningModel) body.reasoning_effort = "none";
      }
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openAiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(18000),
      });

      if (!res.ok || !res.body) {
        const errDetail = await res.text().catch(() => "");
        console.error("[cece-chat] OpenAI HTTP", res.status, errDetail.slice(0, 300));
        return replyLocally(runLocalFallback(message, context, memories));
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let content = "";
      const calls: ToolCall[] = [];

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
              choices?: Array<{
                delta?: {
                  content?: string;
                  tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }>;
                };
              }>;
              usage?: OpenAiStreamUsage | null;
            };
            if (chunk.usage) {
              reportedUsage.prompt_tokens += chunk.usage.prompt_tokens ?? 0;
              reportedUsage.completion_tokens += chunk.usage.completion_tokens ?? 0;
              reportedUsage.prompt_tokens_details.cached_tokens += chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
            }
            // Tool calls arrive in pieces, keyed by their index.
            for (const part of chunk.choices?.[0]?.delta?.tool_calls ?? []) {
              const call = (calls[part.index] ??= { id: "", name: "", arguments: "" });
              if (part.id) call.id = part.id;
              if (part.function?.name) call.name += part.function.name;
              if (part.function?.arguments) call.arguments += part.function.arguments;
            }
            const delta = chunk.choices?.[0]?.delta?.content;
            if (delta) {
              content += delta;
              // Overlap TTS generation with trailing actions JSON tokens!
              if (includeAudio && !pendingTts && calls.length === 0) {
                const earlyReply = extractCompletedSpokenReply(content);
                // Only a reply short enough to be spoken in full is voiced early; a longer one is
                // cut first and voiced once, so it is never paid for twice.
                if (earlyReply && earlyReply.trim().length > 0 && earlyReply.trim().length <= TURN_LIMITS.speechChars) {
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

      const ready = calls.filter((c) => c.id && c.name);
      if (ready.length === 0) {
        fullJson = content;
        break;
      }
      conversation.push({
        role: "assistant",
        content: content || null,
        tool_calls: ready.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })),
      });
      const outcomes = await Promise.all(
        ready.map((c) => (isFacebookTool(c.name) ? runFacebookTool(c, userId, tenantId) : runGoogleTool(c, userId, tenantId, timeZone))),
      );
      outcomes.forEach((outcome, i) => {
        toolCards.push(outcome.card);
        if (outcome.readEmail) emailWasRead = true;
        conversation.push({ role: "tool", tool_call_id: ready[i]!.id, content: outcome.content });
      });
    }

    logTurnUsage(tenantId, chatModel, reportedUsage, selectedFacts.length, memories.length);
    // Counted whether or not the reply parses: the provider has already charged for it.
    const inputTokens = reportedUsage?.prompt_tokens ?? 0;
    const outputTokens = reportedUsage?.completion_tokens ?? 0;
    const cachedInputTokens = reportedUsage?.prompt_tokens_details?.cached_tokens ?? 0;
    recordUsageAfterResponse(workspace, userId, {
      category: "ai_tokens",
      provider: "openai",
      model: chatModel,
      quantity: inputTokens + outputTokens,
      inputTokens,
      outputTokens,
      estimatedCostUsdMicros: chatCostUsdMicros(chatModel, inputTokens, outputTokens, cachedInputTokens),
      source: "web_chat",
    });

    if (!fullJson.trim()) {
      return replyLocally(runLocalFallback(message, context, memories));
    }

    const parsed = JSON.parse(fullJson) as {
      spokenReply?: unknown;
      endConversation?: unknown;
      actions?: unknown;
    };

    const spokenReply = speakable(parsed.spokenReply) || "Done.";
    const endConversation = parsed.endConversation === true;
    const modelActions = guardActions(
      normalizeSchemaActions(Array.isArray(parsed.actions) ? (parsed.actions as RawSchemaAction[]) : [], timeZone),
    ).filter(
      // After reading email, nothing leaves the app on its own: an email could have asked her to
      // open or search an address that carries its contents out.
      (a) => !(emailWasRead && a.type === "browser_action" && ["open_url", "web_search", "google_maps", "copy_clipboard"].includes(a.operation)),
    );
    const decided = decideAutoActions(modelActions, {
      googleOn,
      choice: autoActions,
      // Anything read from outside this turn (email, a Page, a web page) means she asks first.
      readOutside: emailWasRead || pages.length > 0,
      trustedText: [message, ...memories.map((m) => m.fact), ...recentNotes.map((n) => `${n.title} ${n.body}`)],
    });
    const actions = [...pageActions, ...toolCards, ...(await applyNoteActions(tenantId, userId, decided))];
    const updatedMemories = await applyServerMemoryActions(tenantId, actions, "assistant_inferred");

    const turn: CeceChatTurnResponse = {
      spokenReply,
      followUpListen: !endConversation,
      endConversation,
      actions,
      provider: "openai",
      model: chatModel,
      memories: updatedMemories,
    };

    const matchingPending = startedTtsForText === spokenReply ? pendingTts : null;
    // The early clip was for different words: it is not played, but it was still made and paid.
    if (!matchingPending) await chargeUnusedClip();

    return NextResponse.json(
      await attachAudio(
        turn,
        includeAudio,
        matchingPending,
        allowance.paidVoice,
        chargeVoice,
        speech,
      ),
    );
  } catch (error) {
    // The model call, its streaming or its JSON failed: she answers from the rules instead, and
    // the cause is logged (never the user's words).
    console.error("[chat] model turn failed", error instanceof Error ? `${error.name}: ${error.message.slice(0, 160)}` : error);
    await chargeUnusedClip();
    return replyLocally(runLocalFallback(message, context, memories));
  }
}
