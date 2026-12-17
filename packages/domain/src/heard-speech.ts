/**
 * Checks on what the assistant hears before anything is done with it.
 *
 * A microphone picks up more than commands: room noise that a speech recogniser turns into
 * stray syllables, and private details said nearby that were never meant for her. These two
 * functions let the caller drop the first and censor the second before text is shown, sent
 * to a model, or saved.
 */

export type SensitiveKind =
  "secret_key" | "card_number" | "government_id" | "bank_account" | "one_time_code" | "security_code" | "password";

export interface SensitiveScan {
  /** The text with each private value replaced by a bracketed label. */
  redacted: string;
  /** What was found, without duplicates, in the order it was found. */
  kinds: SensitiveKind[];
}

/** Luhn checksum, so a run of digits is only called a card number when it can be one. */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let value = digits.charCodeAt(i) - 48;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

export function redactSensitive(text: string): SensitiveScan {
  const kinds: SensitiveKind[] = [];
  const found = (kind: SensitiveKind) => {
    if (!kinds.includes(kind)) kinds.push(kind);
  };

  // Pasted headers and assignments may contain opaque credentials without a provider prefix.
  let out = text.replace(
    /\b((?:authorization\s*:\s*(?:bearer|basic)\s+|(?:api[ _-]?key|access[ _-]?token|refresh[ _-]?token|client[ _-]?secret)["']?\s*[:=]\s*["']?))([^\s,;"'&<>\[\]]+)/gi,
    (_match, label: string) => {
      found("secret_key");
      return `${label}[secret key]`;
    },
  );

  // Credentials with a recognisable shape: provider API keys, GitHub tokens, AWS key ids, JWTs.
  out = out.replace(
    /\b(?:(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})/g,
    () => {
      found("secret_key");
      return "[secret key]";
    },
  );

  out = out.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (match) => {
    if (!passesLuhn(match.replace(/\D/g, ""))) return match;
    found("card_number");
    return "[card number]";
  });

  out = out.replace(/\b\d{3}-\d{2}-\d{4}\b/g, () => {
    found("government_id");
    return "[ID number]";
  });

  out = out.replace(
    /\b((?:account|routing|iban)\s*(?:number|no\.?|#)?\s*(?:is|:)?\s*)([A-Z]{0,2}\d[\d -]{6,30}\d)\b/gi,
    (_match, lead: string) => {
      found("bank_account");
      return `${lead}[account number]`;
    },
  );

  out = out.replace(
    /\b((?:otp|one[- ]time (?:code|password|pin)|verification code|auth(?:entication)? code)\D{0,12})(\d{4,8})\b/gi,
    (_match, lead: string) => {
      found("one_time_code");
      return `${lead}[one-time code]`;
    },
  );

  out = out.replace(
    /\b((?:pin|cvv|cvc|security code)(?:\s+(?:number|code))?\s*(?:is|was|:|=)?\s*)(\d{3,8})\b/gi,
    (_match, lead: string) => {
      found("security_code");
      return `${lead}[security code]`;
    },
  );

  // Spoken passphrases can contain spaces. Do not guess where the secret ends within a line.
  out = out.replace(
    /\b((?:password|passcode|pass[ -]?phrase)(?:\s+(?:is|was|to)\s+|\s*[:=]\s*))([^\r\n]+)/gi,
    (_match, lead: string) => {
      found("password");
      return `${lead}[password]`;
    },
  );

  return { redacted: out, kinds };
}

const FILLER_WORDS = new Set(["uh", "uhh", "um", "umm", "hm", "hmm", "mm", "mhm", "ah", "oh", "er", "huh"]);
/** Real one- and two-letter things people say to an assistant, in English and Tagalog ("oo" is yes). */
const SHORT_WORDS = new Set(["ok", "no", "hi", "yo", "go", "up", "on", "yes", "oo", "po"]);

/**
 * True when a transcript is what a recogniser produces from noise rather than from speech:
 * nothing at all, lone fillers, a stray syllable, or text mostly in a non-Latin script
 * (speech mis-heard as a language written in another script; Tagalog is written in Latin letters).
 */
export function isUnintelligibleSpeech(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = text.match(/\p{Script=Latin}/gu) ?? [];
  if (letters.length > 0 && latin.length / letters.length < 0.7) return true;

  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return true;
  if (words.every((word) => FILLER_WORDS.has(word))) return true;
  const only = words[0];
  return words.length === 1 && only !== undefined && only.length <= 2 && !SHORT_WORDS.has(only) && !/\d/.test(only);
}
