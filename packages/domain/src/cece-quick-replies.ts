/**
 * Short turns Cece answers without the AI model: thanks, "okay", "stop", "never mind", "no
 * thanks" after "anything else?", and a few app controls. A model turn costs about 2,600 input
 * tokens and a spoken line of about 80 characters; these answers cost nothing to write and only
 * a few characters to speak.
 *
 * Only whole messages match, so anything with more in it ("thanks, and draft a reply to Ana")
 * still goes to the model. Words whose meaning depends on her last line, such as "yes", "okay"
 * or "no" after she asked a question, also go to the model: it knows what she offered.
 */

export type QuickReplyAction =
  | { type: "set_drawer"; drawer: "settings" | "voice" | "none" }
  | { type: "update_pref"; muted: boolean }
  | { type: "browser_action"; operation: "fullscreen" | "exit_fullscreen" | "reload" };

export interface QuickReply {
  spokenReply: string;
  endConversation: boolean;
  actions: QuickReplyAction[];
}

export interface QuickReplyOptions {
  /** The conversation so far, oldest first; only her last line is read. */
  history?: ReadonlyArray<{ role: string; content: string }>;
  /** The user's first name, for "You're welcome, Ana." */
  firstName?: string;
}

const THANKS = new Set([
  "thanks",
  "thank you",
  "thanks a lot",
  "thanks so much",
  "thank you so much",
  "thank you very much",
  "many thanks",
  "much appreciated",
  "appreciate it",
  "i appreciate it",
  "cheers",
]);

/** Acknowledgements that mean "yes" when she has just asked something, so they only match otherwise. */
const ACKNOWLEDGEMENTS = new Set([
  "ok",
  "okay",
  "alright",
  "all right",
  "got it",
  "understood",
  "cool",
  "great",
  "perfect",
  "nice",
  "good",
  "sounds good",
  "very good",
]);

const STOP = new Set([
  "stop",
  "stop it",
  "cancel",
  "cancel that",
  "never mind",
  "nevermind",
  "forget it",
  "forget about it",
  "be quiet",
  "quiet",
  "hush",
  "shush",
  "enough",
  "that's enough",
]);

/** "Nothing more" answers to "Anything else?"; elsewhere a bare "no" needs the model. */
const NOTHING_ELSE = new Set([
  "no",
  "nope",
  "no thanks",
  "no thank you",
  "nothing",
  "nothing else",
  "that's it",
  "that's all",
  "i'm good",
  "i'm fine",
  "all good",
  "we're good",
  "not now",
  "not right now",
]);

interface ControlRule {
  phrases: ReadonlySet<string>;
  reply: QuickReply;
}

const control = (phrases: string[], spokenReply: string, action: QuickReplyAction): ControlRule => ({
  phrases: new Set(phrases),
  reply: { spokenReply, endConversation: false, actions: [action] },
});

const CONTROLS: ControlRule[] = [
  control(
    ["mute", "mute yourself", "mute your voice", "mute the voice", "mute voice", "go silent"],
    "Muted.",
    { type: "update_pref", muted: true },
  ),
  control(
    ["unmute", "unmute yourself", "unmute your voice", "unmute the voice", "unmute voice"],
    "I'm back.",
    { type: "update_pref", muted: false },
  ),
  control(
    ["settings", "open settings", "show settings", "open the settings", "show the settings", "open my settings"],
    "Here are your settings.",
    { type: "set_drawer", drawer: "settings" },
  ),
  control(
    ["voice settings", "open voice settings", "show voice settings", "open the voice settings", "show the voice settings"],
    "Here are the voice settings.",
    { type: "set_drawer", drawer: "voice" },
  ),
  control(
    ["close settings", "close the settings", "close the panel", "close the drawer", "close this", "close that"],
    "Closed.",
    { type: "set_drawer", drawer: "none" },
  ),
  control(
    ["full screen", "fullscreen", "go full screen", "go fullscreen", "enter full screen", "make it full screen"],
    "Full screen.",
    { type: "browser_action", operation: "fullscreen" },
  ),
  control(
    ["exit full screen", "exit fullscreen", "leave full screen", "close full screen", "stop full screen"],
    "Done.",
    { type: "browser_action", operation: "exit_fullscreen" },
  ),
  control(
    ["reload", "refresh", "reload the page", "refresh the page", "reload page", "refresh page"],
    "Reloading.",
    { type: "browser_action", operation: "reload" },
  ),
];

/**
 * The message as a bare phrase: lower case, curly apostrophes made straight, punctuation dropped,
 * and her name or "please" at either end taken off ("Okay Cece, thanks!" is "thanks").
 */
export function normalizeQuickPhrase(message: string): string {
  let phrase = message
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  phrase = phrase.replace(/^(?:(?:hey|hi|ok|okay|oh) )?cece(?: |$)/, "").trim();
  phrase = phrase.replace(/(?:^| )cece$/, "").trim();
  phrase = phrase.replace(/^please /, "").replace(/ please$/, "").trim();
  return phrase;
}

/** Her last line when it was a question, so a short answer may be a reply to it; otherwise null. */
function lastReplyAsked(history: QuickReplyOptions["history"]): string | null {
  if (!history) return null;
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn?.role !== "assistant") continue;
    return /\?\s*$/.test(turn.content) ? turn.content : null;
  }
  return null;
}

/** Her answer when the message is one of the short turns above; null sends it on to the rules and the model. */
export function matchQuickReply(message: string, options: QuickReplyOptions = {}): QuickReply | null {
  if (typeof message !== "string") return null;
  const phrase = normalizeQuickPhrase(message);
  // "Okay Cece" alone is "okay"; her name alone is a call to listen, which the greeting rule answers.
  if (!phrase) return null;
  const question = lastReplyAsked(options.history);
  const name = options.firstName?.trim();

  if (THANKS.has(phrase)) {
    // The reply schema ends the conversation on thanks; the rules do the same.
    return { spokenReply: name ? `You're welcome, ${name}.` : "You're welcome.", endConversation: true, actions: [] };
  }
  if (STOP.has(phrase)) {
    return { spokenReply: "Of course.", endConversation: true, actions: [] };
  }
  // App controls mean the same thing whatever she said last.
  for (const rule of CONTROLS) {
    if (rule.phrases.has(phrase)) return { ...rule.reply, actions: [...rule.reply.actions] };
  }
  if (question) {
    // "No thanks" to "Anything else?" closes the talk; to any other question it is an answer the model must read.
    if (NOTHING_ELSE.has(phrase) && /\b(?:anything|something) (?:else|more)\b/i.test(question)) {
      return { spokenReply: "Very good. I'm here when you need me.", endConversation: true, actions: [] };
    }
    return null;
  }
  if (ACKNOWLEDGEMENTS.has(phrase)) {
    return { spokenReply: "Very good.", endConversation: false, actions: [] };
  }
  return null;
}
