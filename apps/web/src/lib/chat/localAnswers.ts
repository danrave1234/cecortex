import type { CeceAppContextPayload, CeceChatTurnResponse, CeceClientAction } from "../ceceActions";
import { LOOKS } from "../ceceLooks";
import { memorySave } from "../memoryRequests";

/**
 * Replies that need no model: the rules that answer a plain request, and the fixed lines she
 * says when the model cannot be used. They cost nothing and still work out of credits.
 */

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

/** A reply the server wrote itself. It keeps the conversation open unless told otherwise. */
export function localTurn(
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

/**
 * What she says when the model is not answering, by reason. One line each, so a user who is out
 * of credits or behind a bad connection is never told that she misheard them.
 */
export const WITHOUT_MODEL = {
  /** No credits left, or the balance could not be read. */
  noAllowance: "I can't reach the AI right now. I can still change settings and take notes.",
  /** The model was asked and did not answer: a timeout, a provider error, a reply that would not parse. */
  noAnswer: "I lost the connection for a moment. Please say that again.",
  /** The turn must use the private AI project and that key is not set. */
  noPrivateKey: "I can't continue this conversation yet. The private AI key has not been set up on this server.",
  /** No model is configured at all, as on a developer's machine without a key. */
  noModel: "I didn't catch that. Would you say it again?",
} as const;

/** The rule that fits the request, or the line for why the model is not answering. */
export function answerWithoutModel(
  message: string,
  context: CeceAppContextPayload,
  reason: keyof typeof WITHOUT_MODEL,
): CeceChatTurnResponse {
  return matchLocalIntent(message, context) ?? localTurn(WITHOUT_MODEL[reason]);
}

// If a qualification could change consent, a fallback must leave the action alone.
const qualified =
  /\b(?:no|not|never|don['’]?t|can['’]?t|won['’]?t|shouldn['’]?t|wouldn['’]?t|couldn['’]?t|do\s+not|instead|but|unless|if|when|until|before|after|only|except|without|maybe|perhaps|later|wait|stop|cancel|avoid|huwag|wag|hindi|di|pero|kung|kapag|pag|baka|muna|teka|saka|mamaya|bawal)\b/i;

export function isPlainRequest(message: string): boolean {
  if (/^(?:can you )?help(?: me)?[?!.]?$/i.test(message.trim())) return true;
  return (
    message.trim().split(/\s+/).length <= 7 &&
    !qualified.test(message) &&
    !/[?;"“”\n]|\b(?:or|and|then|why|how|what if|should|might|bakit|paano|o|at saka)\b/i.test(message)
  );
}

/** The rules: a reply and its actions when the request matches one, otherwise null. */
export function matchLocalIntent(message: string, context: CeceAppContextPayload): CeceChatTurnResponse | null {
  // A direct theme switch can stand alone before a separate request for advice.
  // Never split a qualified instruction, or extract a write or browser action from a compound request.
  const themeAndAdvice =
    /^(?:could|can|would) you (switch to (?:dark|light) mode) and (?:also )?tell me how to [a-z ]+\?$/i.exec(message);
  if (themeAndAdvice?.[1] && !qualified.test(message)) message = themeAndAdvice[1];
  if (!isPlainRequest(message) || /https?:\/\//i.test(message)) return null;
  const lower = message.trim().toLowerCase();
  const command = lower
    .replace(/^(?:(?:hey )?cece[,\s]+)?(?:(?:can|could|would) you )?(?:please )?/, "")
    .replace(/(?:,? please)?[!.]*$/, "");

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

  const save = memorySave(message);
  if (save) return localTurn(save.spokenReply, save.actions);

  if (
    /^(?:hi|hello|hey|hey there|yo|good morning|good afternoon|good evening|can you hear me|are you there|let'?s talk|talk to me)(?:[\s,]+cece)?[!.,?\s]*$/i.test(
      lower,
    ) ||
    /\b(can you hear me|are you listening)\b/.test(lower)
  ) {
    return localTurn(`At your service, ${context.firstName}.`);
  }

  // "Help me with our policy" needs context. Only introduce Cece for a standalone request.
  if (
    /^(?:(?:hey )?cece[,\s]+)?(?:please )?(?:who are you|what can you do|what do you do|(?:can you )?help(?: me)?)(?:[,\s]+(?:cece|please))?[!.,?\s]*$/.test(
      lower,
    )
  ) {
    return localTurn(
      `I'm ${context.assistantName}. I remember your customers, draft your messages and run the app for you.`,
    );
  }

  if (/\b(bye|goodbye|see you|stop talking|end conversation|hang up|that'?s all)\b/.test(lower)) {
    return localTurn("Very good. I'm here when you need me.", [], true);
  }

  if (
    /^(?:(?:switch(?: to)?|turn on|use|enable|set|change to) )?(?:dark mode|evening mode|lights off|night mode|dark theme)$/.test(
      command,
    )
  ) {
    return localTurn("Evening mode, as you wish.", [{ type: "switch_theme", theme: "evening" }]);
  }
  if (
    /^(?:(?:switch(?: to)?|turn on|use|enable|set|change to) )?(?:light mode|daylight|lights on|bright mode|light theme)$/.test(
      command,
    )
  ) {
    return localTurn("Daylight, as you wish.", [{ type: "switch_theme", theme: "daylight" }]);
  }

  // "Change your look to halo", "use the visor look".
  if (/^(?:change|use|set|switch|try)\b/.test(command) && /\b(look|appearance|style)\b/.test(command)) {
    const wanted = LOOKS.find((l) => new RegExp(`\\b${l.id}\\b`).test(lower));
    if (wanted) return localTurn(`Done. ${wanted.name} it is.`, [{ type: "set_look", look: wanted.id }]);
  }

  const mapsMatch = command.match(/^(?:maps?|directions?|locate|find on map)\s+(?:for|to|of)?\s*(.+)$/i);
  if (mapsMatch?.[1]) {
    const place = mapsMatch[1].trim();
    return localTurn(`Opening maps for ${place}.`, [
      { type: "browser_action", operation: "google_maps", target: place },
    ]);
  }

  // "Open a draft email" asks her to write something, not to visit a site: the model handles it.
  const aboutWriting = /\b(?:e-?mails?|drafts?|messages?|letters?|replies|reply|write|compose)\b/i.test(lower);
  const openMatch = aboutWriting ? null : command.match(/^(?:open|go to|launch|visit)\s+(.+)$/i);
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
