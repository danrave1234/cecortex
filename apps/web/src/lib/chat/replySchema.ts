import { CECE_DRAWERS, type CeceClientAction, type CeceDrawer, type DraftKind } from "../ceceActions";
import type { ClientMemoryCategory } from "../ceceClientMemory";
import { LOOK_IDS, type LookId } from "../ceceLooks";

/**
 * The shape of a model reply: the JSON schema the provider is held to, the same shape as a
 * type, and the step that turns what came back into the app's actions. Nothing here decides
 * whether an action may run; see `turnOutcome.ts` for that.
 */

/**
 * One action as the model writes it. Each action carries only its own fields (see
 * `RESPONSE_JSON_SCHEMA`), so every field but `type` may be absent.
 */
export interface RawSchemaAction {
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
    | "cancel_pending"
    | "schedule_review";
  theme?: "daylight" | "evening" | null;
  look?: LookId | null;
  palette?: "Green and gold" | "Navy and teal" | "Ink and bronze" | "Wine and amber" | null;
  drawer?: CeceDrawer | null;
  proactiveCalls?: boolean | null;
  quietHours?: boolean | null;
  urgency?: "urgent" | "important" | null;
  muted?: boolean | null;
  voice?: string | null;
  ttsProvider?: "elevenlabs" | "edge" | null;
  browserOp?:
    "open_url" | "web_search" | "google_maps" | "copy_clipboard" | "fullscreen" | "exit_fullscreen" | "reload" | null;
  target?: string | null;
  memoryOp?: "remember" | "forget" | "open_drawer" | null;
  clientName?: string | null;
  memoryFact?: string | null;
  memoryCategory?: ClientMemoryCategory | null;
  draftKind?: DraftKind | null;
  draftTo?: string | null;
  draftSubject?: string | null;
  draftBody?: string | null;
  answerTitle?: string | null;
  answerBody?: string | null;
  noteTitle?: string | null;
  noteBody?: string | null;
  closeWhich?: "all" | "made" | "did" | null;
  eventTitle?: string | null;
  eventStart?: string | null;
  eventEnd?: string | null;
  eventLocation?: string | null;
  eventAttendees?: string | null;
  eventDetails?: string | null;
  /** schedule_review only; read by `parseScheduleRequest`. */
  taskTitle?: string | null;
  taskStart?: string | null;
  taskRepeat?: string | null;
  taskBriefing?: boolean | null;
}

export function normalizeSchemaActions(raw: RawSchemaAction[], timeZone = "UTC"): CeceClientAction[] {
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
        if (item.drawer && (CECE_DRAWERS as readonly string[]).includes(item.drawer)) {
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
      case "close_cards":
        actions.push({ type: "close_cards", which: item.closeWhich ?? "all" });
        break;
      case "send_email":
        if (item.draftTo && item.draftBody) {
          actions.push({
            type: "send_email",
            to: item.draftTo,
            subject: item.draftSubject ?? "",
            body: item.draftBody,
          });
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

const TEXT = { type: "string" };
const OPTIONAL_TEXT = { type: ["string", "null"] };
const OPTIONAL_FLAG = { type: ["boolean", "null"] };
const oneOf = (values: readonly string[]) => ({ type: "string", enum: [...values] });
const optionalOneOf = (values: readonly string[]) => ({ type: ["string", "null"], enum: [...values, null] });

/**
 * One action's shape: its type and only the fields that action uses. A single shape holding
 * every field made each action cost about 150 output tokens of nulls; output is the most
 * expensive part of a turn.
 */
function actionShape(type: RawSchemaAction["type"], fields: Record<string, object> = {}) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["type", ...Object.keys(fields)],
    properties: { type: { type: "string", enum: [type] }, ...fields },
  };
}

export const RESPONSE_JSON_SCHEMA = {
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
          anyOf: [
            actionShape("switch_theme", { theme: oneOf(["daylight", "evening"]) }),
            actionShape("set_palette", {
              palette: oneOf(["Green and gold", "Navy and teal", "Ink and bronze", "Wine and amber"]),
            }),
            actionShape("set_look", { look: oneOf(LOOK_IDS) }),
            actionShape("set_drawer", { drawer: oneOf(CECE_DRAWERS) }),
            actionShape("update_pref", {
              proactiveCalls: OPTIONAL_FLAG,
              quietHours: OPTIONAL_FLAG,
              urgency: optionalOneOf(["urgent", "important"]),
              muted: OPTIONAL_FLAG,
              voice: OPTIONAL_TEXT,
              ttsProvider: optionalOneOf(["elevenlabs", "edge"]),
            }),
            actionShape("browser_action", {
              browserOp: oneOf([
                "open_url",
                "web_search",
                "google_maps",
                "copy_clipboard",
                "fullscreen",
                "exit_fullscreen",
                "reload",
              ]),
              target: OPTIONAL_TEXT,
            }),
            actionShape("memory_action", {
              memoryOp: oneOf(["remember", "forget", "open_drawer"]),
              clientName: OPTIONAL_TEXT,
              memoryFact: OPTIONAL_TEXT,
              memoryCategory: optionalOneOf(["preference", "budget", "product", "timeline", "note"]),
            }),
            actionShape("show_draft", {
              draftKind: oneOf(["email", "message", "post", "document"]),
              draftTo: OPTIONAL_TEXT,
              draftSubject: TEXT,
              draftBody: TEXT,
            }),
            actionShape("show_answer", { answerTitle: TEXT, answerBody: TEXT }),
            actionShape("save_note", { noteTitle: TEXT, noteBody: TEXT }),
            actionShape("close_cards", { closeWhich: oneOf(["all", "made", "did"]) }),
            actionShape("propose_event", {
              eventTitle: TEXT,
              eventStart: TEXT,
              eventEnd: TEXT,
              eventLocation: OPTIONAL_TEXT,
              eventAttendees: OPTIONAL_TEXT,
              eventDetails: OPTIONAL_TEXT,
            }),
            actionShape("send_email", { draftTo: TEXT, draftSubject: TEXT, draftBody: TEXT }),
            actionShape("cancel_pending"),
            actionShape("schedule_review", {
              taskTitle: TEXT,
              taskStart: { type: "string", description: "The user's local date and time, YYYY-MM-DDTHH:MM." },
              taskRepeat: oneOf(["once", "daily", "weekly", "monthly"]),
              taskBriefing: { type: "boolean" },
            }),
          ],
        },
      },
    },
  },
};

/** A model reply as it arrived: her words uncut, and the actions before any check. */
export interface ModelReply {
  spokenReply: unknown;
  endConversation: boolean;
  actions: RawSchemaAction[];
}

/** The reply the model streamed, or null when it is not the JSON the schema asks for. */
export function parseModelReply(json: string): ModelReply | null {
  try {
    const parsed = JSON.parse(json) as { spokenReply?: unknown; endConversation?: unknown; actions?: unknown } | null;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const actions = parsed.actions === undefined ? [] : parsed.actions;
    if (!Array.isArray(actions) || actions.some((a) => !a || typeof a !== "object" || Array.isArray(a))) return null;
    return {
      spokenReply: parsed.spokenReply,
      endConversation: parsed.endConversation === true,
      actions,
    };
  } catch {
    return null;
  }
}
