import { clampText, TURN_LIMITS } from "@cecortex/domain";
import { isTrustedRecipient, type AutoActions } from "../autoActions";
import { GOOGLE_APPROVAL_UNAVAILABLE, type CeceClientAction } from "../ceceActions";
import { OWNER_DESKS } from "../ownerDesks";

/**
 * The decisions made once the model has replied: which of its actions may go on, which may run
 * without a press, and what she finally says. Each is decided here, once, by a function with no
 * side effects, so nothing later in the turn can quietly change the answer.
 */

/**
 * Her spoken reply, cut at the end of a sentence when it runs past the limit, so she never stops
 * mid-word. Anything longer belongs in a written card.
 */
export function speakable(text: unknown): string {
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
export function decideAutoActions(
  actions: CeceClientAction[],
  ctx: { googleOn: boolean; choice: AutoActions; review: boolean; message: string },
): CeceClientAction[] {
  const command = ctx.message.trim().replace(/^(?:(?:hey )?cece[, ]+)?(?:please )?/i, "");
  // Words inside a mailbox (e.g. draft@example.org) are not instructions.
  const intent = command.replace(/[^\s,;<>?]+@[^\s,;<>?]+/g, " ").replace(/\s+/g, " ");
  const writes = actions.filter(
    (a) => a.type === "send_email" || a.type === "propose_event" || a.type === "show_draft",
  );
  const allowed =
    ctx.googleOn &&
    !ctx.review &&
    writes.length === 1 &&
    !actions.some((a) => a.type === "cancel_pending") &&
    // Tagalog too: "huwag"/"wag" (don't), "hindi" (not), "teka" (wait), "pero" (but), "kung" (if),
    // "muna" (for now, as in "wag muna").
    !/\b(?:only after|pending|approval|approve|ask me|confirm(?:ation)?|preview|review first|before you|until|but|kapag|pag pumayag|pagkatapos|bago|hintay|lang muna)\b/i.test(
      intent,
    ) &&
    !/\?|\b(?:don['’]?t|not|never|unless|if|cancel|wait|stop|instead|without|except|huwag|wag|hindi|teka|pero|kung|muna)\b/i.test(
      intent,
    );
  return actions.map((a) => {
    if (a.type === "send_email") {
      return {
        ...a,
        auto:
          allowed &&
          ctx.choice.sendEmail &&
          /^(?:send|email)\b/i.test(command) &&
          !/\b(?:draft|sample|example|unsent)\b/i.test(intent) &&
          isTrustedRecipient(a.to, [command]),
      };
    }
    if (a.type === "propose_event")
      return {
        ...a,
        auto:
          allowed &&
          ctx.choice.addEvent &&
          !a.attendees?.length &&
          /^(?:schedule|book|add|create|set up|(?:paki|i)[ -]?(?:schedule|book|add))\b/i.test(command),
      };
    if (a.type === "show_draft" && a.kind === "email")
      return {
        ...a,
        autoSave:
          allowed && ctx.choice.saveDraft && /^(?:write|draft|compose|prepare|(?:paki|i)[ -]?draft)\b/i.test(command),
      };
    return a;
  });
}

/** Browser operations that could carry a page's or an email's contents somewhere else. */
const CARRIES_OUT = ["open_url", "web_search", "google_maps", "copy_clipboard"];

export interface ActionPolicy {
  /** The turn read a web page, an email, Page content or imported labels. */
  readOutside: boolean;
  /** `readOutside`, or the request points at a client only by a pronoun. */
  review: boolean;
  /** See `ownsDesks`. */
  ownerDesk: boolean;
}

export interface PermittedActions {
  actions: CeceClientAction[];
  /** She tried to save a fact or a note and this turn may not. */
  saveRefused: boolean;
}

/**
 * Which of the model's actions may go on. Text from outside (a page, an email, a comment) can be
 * written to steer her, so in a turn that read any she may not open or search an address, and
 * may not save memory or notes. The owner's desks are not opened for anyone else, since their
 * routes would refuse them.
 */
export function permitModelActions(actions: readonly CeceClientAction[], policy: ActionPolicy): PermittedActions {
  const savesMemory = (a: CeceClientAction) => a.type === "memory_action" && a.operation !== "open_drawer";
  const refusedSave = (a: CeceClientAction) =>
    (policy.review && savesMemory(a)) || (policy.readOutside && a.type === "save_note");
  const refused = (a: CeceClientAction) =>
    refusedSave(a) ||
    (policy.readOutside && a.type === "update_pref") ||
    (policy.readOutside && a.type === "browser_action" && CARRIES_OUT.includes(a.operation)) ||
    (!policy.ownerDesk && a.type === "set_drawer" && (OWNER_DESKS as readonly string[]).includes(a.drawer));
  return { actions: actions.filter((a) => !refused(a)), saveRefused: actions.some(refusedSave) };
}

function noteReceipt(results: readonly CeceClientAction[]) {
  const notes = results.filter((action) => action.type === "save_note");
  if (!notes.length) return null;
  const saved = notes.filter((note) => !note.failed && note.noteId?.trim()).length;
  if (!saved)
    return { complete: false, line: notes.length === 1 ? "I couldn’t save the note." : "I couldn’t save those notes." };
  if (saved < notes.length)
    return { complete: false, line: "I saved " + saved + " of " + notes.length + " notes. Check the unsaved cards." };
  return { complete: true, line: notes.length === 1 ? "I saved your note." : "I saved all " + saved + " notes." };
}

/** This turn cannot send mail or book a calendar event. Those receipts arrive on separate routes. */
function unverifiedClaim(facts: SpokenFacts) {
  const text = facts.own.replace(/"[^"]*"|“[^”]*”|‘[^’]*’|(?:^|\s)'[^']*'(?=\s|$|[.!?])/g, " ");
  if (/^(?:draft|sample|quote|example|suggested reply)\s*:/i.test(text)) return false;
  for (const sentence of text.match(/[^.!?]+[.!?]*/g) ?? []) {
    if (sentence.endsWith("?")) continue;
    const line = sentence.trim();
    if (/^it (?:is|was) in your (?:gmail|drafts)\b/i.test(line)) return true;
    const claim = line.match(
      /(?:^|[,;:—]\s*|\band\s+)(?:okay[, ]+|yes[, ]+|done[, ]+)?(?:i|we)(?:['’]ve| have)?\s+(?:(?:just|already|successfully|now|went ahead and|gone ahead and)\s+)*(.+)/i,
    )?.[1];
    if (
      claim &&
      /\band (?:i |we )?(?:sent|emailed|delivered|booked)\b/i.test(claim) &&
      !/\b(?:not|never|haven['’]t|didn['’]t)\b/i.test(claim)
    )
      return true;
    if (/^(?:sent|emailed|delivered|booked|email sent|message sent|event added)\b/i.test(line)) return true;
    if (
      /^(?:the |your )?(?:email|message|invite|invitation|draft) (?:is |was |has been )?(?:sent|delivered|on its way|in your (?:gmail|drafts))\b/i.test(
        line,
      )
    )
      return true;
    if (
      claim &&
      /^(?:sent|emailed|mailed|delivered|forwarded|booked|completed|finished|submitted|published|posted|added .+ (?:to|on) (?:your |the )?calendar|saved .+ (?:to|in) (?:your )?gmail)\b/i.test(
        claim,
      )
    )
      return true;
    if (
      claim &&
      /^(?:scheduled|set up|created|added|set)\b/i.test(claim) &&
      !(/^created (?:a |the |your )?draft\b/i.test(claim) && facts.prepared.some((a) => a.type === "show_draft")) &&
      (!facts.scheduled || !/\b(?:reminder|review|briefing)\b/i.test(claim))
    )
      return true;
    if (
      claim &&
      /^(?:saved|stored|remembered|noted (?:it|that|your note)|recorded|deleted|removed|updated)\b/i.test(claim) &&
      !/\b(?:draft|example|quote)\b/i.test(claim) &&
      !facts.memoryChanged
    )
      return true;
    if (
      /^(?:done|all done|completed|saved|scheduled|noted|i['’]ve done it)[.!]*$/i.test(line) &&
      !facts.scheduled &&
      !facts.memoryChanged &&
      !facts.prepared.length
    )
      return true;
  }
  return false;
}

export interface SpokenFacts {
  local?: boolean;
  results?: readonly CeceClientAction[];
  memoryChanged?: boolean;
  scheduled?: boolean;
  /** Her own words, already cut for speech. */
  own: string;
  /** The model's actions after the approval system has looked at them. */
  prepared: readonly CeceClientAction[];
  /** She asked to send an email or add an event, whether or not the request survived the checks. */
  askedToWrite: boolean;
  /** From `permitModelActions`. */
  saveRefused: boolean;
  /** From `applyScheduleRequests`. */
  scheduleProblem?: string;
  /** From `applyMemoryActions`. */
  memoryProblem?: string;
}

/**
 * What she finally says. Her own words stand unless one of these is true, checked in this order;
 * the first that applies is spoken, because it is the thing the user most needs to hear:
 *
 * 1. a note or fact was not saved or removed;
 * 2. a review was not scheduled;
 * 3. Google approvals are unavailable;
 * 4. an email or event is waiting on its card (the model cannot know if it will be approved);
 * 5. she asked to send or add something and it failed the checks;
 * 6. a save was refused or a note receipt determines what happened;
 * 7. a completion claim has no supporting result.
 */
export function settleSpokenReply(facts: SpokenFacts): string {
  const receipt = noteReceipt(facts.results ?? []);
  if (receipt && !receipt.complete) return receipt.line;
  if (facts.memoryProblem) return facts.memoryProblem;
  if (facts.scheduleProblem) return facts.scheduleProblem;
  if (facts.local) return receipt?.line ?? facts.own;

  const { prepared } = facts;
  if (prepared.some((a) => "approvalUnavailable" in a && a.approvalUnavailable)) return GOOGLE_APPROVAL_UNAVAILABLE;
  const writes = prepared.filter((a) => a.type === "send_email" || a.type === "propose_event");
  if (writes.length > 1) return "Please review each action on its card. Nothing has run yet.";
  const write = writes[0];
  if (write) {
    if (!write.approval) return "I couldn’t enable that action. Check Connections and ask again.";
    if (write.type === "send_email") {
      return write.auto
        ? "Sending in ten seconds. Say stop to cancel."
        : "The email is ready for you to review and send.";
    }
    return write.auto
      ? "Adding this in ten seconds. Say stop to cancel."
      : "Review the event before adding it to your calendar.";
  }
  if (facts.askedToWrite) return "I couldn’t verify the details. Please check the time or recipient and ask again.";
  if (facts.saveRefused)
    return "I didn’t change your notes or memory. Tell me the exact detail and client name separately.";
  if (receipt) return receipt.line;
  if (unverifiedClaim(facts)) {
    if (prepared.some((a) => a.type === "show_draft")) return "Your draft is ready to review.";
    return "I couldn’t confirm that action. Please check before trying again.";
  }
  return facts.own;
}
