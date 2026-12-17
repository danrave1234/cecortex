import { redactSensitive } from "@cecortex/domain";
import type { CeceWorkspaceIdentity } from "../ceceAccess";
import type { CeceClientAction } from "../ceceActions";
import { forgetClientFact, rememberClientFact, type ClientMemorySource } from "../ceceClientMemory";
import { createNote } from "../workspaceNotes";
import { parseScheduleRequest, scheduleRefused, scheduleReview } from "./schedules";

/**
 * What a turn's actions change on the server: saved facts, notes and scheduled reviews. Each
 * step reports what really happened, so the card beside her and what she says can be truthful.
 */

export interface MemoryOutcome {
  memoryChanged: boolean;
  /** The actions that went through; one that was refused or failed is left out. */
  actions: CeceClientAction[];
  /** Why a fact was not saved or removed, in her words. It replaces what she was going to say. */
  problem?: string;
}

/**
 * Saves or forgets what a turn's actions ask for. `source` records who worded the fact: the
 * user's own words (the rules) or the model's paraphrase of them.
 */
export async function applyMemoryActions(
  tenantId: string,
  actions: CeceClientAction[],
  source: ClientMemorySource,
  access: CeceWorkspaceIdentity["memoryAccess"],
  signal: AbortSignal,
): Promise<MemoryOutcome> {
  let changed = false;
  let problem: string | undefined;
  const skipped = new Set<CeceClientAction>();
  for (const action of actions) {
    if (signal.aborted) break;
    const opensMemory = action.type === "set_drawer" && action.drawer === "memory";
    if (!opensMemory && action.type !== "memory_action") continue;
    if (access !== "manage" && access !== "read") {
      problem = "You don’t have access to this workspace’s client memory.";
    } else if (action.type !== "memory_action" || action.operation === "open_drawer") {
      continue;
    } else if (access !== "manage") {
      problem = "Your access to client memory is read-only.";
    } else {
      // A failed write must not trigger model fallback and replay an earlier action.
      try {
        if (action.operation === "remember" && action.fact?.trim()) {
          await rememberClientFact({
            tenantId,
            clientName: action.clientName,
            fact: redactSensitive(action.fact).redacted,
            category: action.category,
            source,
          });
          changed = true;
          continue;
        }
        if (action.operation === "forget") {
          if (await forgetClientFact({ tenantId, clientName: action.clientName, query: action.fact })) {
            changed = true;
            continue;
          }
          problem = "I couldn’t match a memory to remove. Which saved fact did you mean?";
        } else {
          problem = "What would you like me to remember?";
        }
      } catch {
        problem = "I couldn’t confirm the change. Please check client memory before trying again.";
      }
    }
    skipped.add(action);
  }
  return { memoryChanged: changed, actions: actions.filter((a) => !skipped.has(a)), problem };
}

/**
 * Saves the notes a turn's actions ask for and marks each action with the saved note's id, or as
 * failed, so the card beside her says truthfully whether it was saved.
 */
export async function applyNoteActions(
  tenantId: string,
  userId: string,
  actions: CeceClientAction[],
  signal: AbortSignal,
): Promise<CeceClientAction[]> {
  const result: CeceClientAction[] = [];
  for (const action of actions) {
    if (signal.aborted) break;
    if (action.type !== "save_note") {
      result.push(action);
      continue;
    }
    try {
      const note = await createNote({ tenantId, userId, title: action.title, body: action.body, source: "assistant" });
      result.push(
        note?.id?.trim()
          ? { ...action, title: note.title, body: note.body, noteId: note.id }
          : { ...action, failed: true },
      );
    } catch {
      result.push({ ...action, failed: true });
    }
  }
  return result;
}

/** Reviews one request may schedule, so a muddled reply cannot fill the workspace's limit. */
const MAX_SCHEDULES_PER_TURN = 3;

export interface ScheduleOutcomes {
  /** One card per request, saying what was set or why it was not. */
  cards: CeceClientAction[];
  /** What she says when a review was not set. It replaces what she was going to say. */
  problem?: string;
}

/**
 * Sets the reminders and recurring reviews the model asked for. Only the owner may, never in a
 * turn that read outside text, and the scheduler's own answer decides what the card says.
 */
export async function applyScheduleRequests(
  requests: readonly unknown[],
  ctx: { tenantId: string; timeZone: string; ownerDesk: boolean; readOutside: boolean; message: string },
  signal: AbortSignal,
): Promise<ScheduleOutcomes> {
  const cards: CeceClientAction[] = [];
  let problem: string | undefined;
  for (const item of requests.slice(0, MAX_SCHEDULES_PER_TURN)) {
    if (signal.aborted) break;
    const request = parseScheduleRequest(item);
    const outcome = !request
      ? scheduleRefused("Check the day and time.", "I couldn't work out when. Tell me the day and time.")
      : !ctx.ownerDesk
        ? scheduleRefused(
            "Only the workspace owner can schedule reviews.",
            "Only the workspace owner can schedule reviews.",
          )
        : ctx.readOutside
          ? scheduleRefused(
              "Ask again in a message of your own.",
              "I didn't schedule that. Ask me again in a message of your own.",
            )
          : // A briefing reads the workspace's leads each time it runs, so the user must have asked for one in their own words.
            await scheduleReview(
              ctx.tenantId,
              { ...request, briefing: request.briefing && /\bbrief/i.test(ctx.message) },
              ctx.timeZone,
            );
    cards.push(outcome.card);
    if (!outcome.ok && outcome.spokenReply) problem = outcome.spokenReply;
  }
  return { cards, problem };
}
