/**
 * Rewrites text so a text-to-speech voice reads it the way a person would say it.
 *
 * Local and free voices read what they are given literally: a dash becomes a pause of random
 * length or the word "dash", "3BR" is spelled out letter by letter, a currency sign is dropped.
 * The assistant's captions keep the original text; only the copy sent to a voice goes through here.
 */

export interface SpokenTextOptions {
  /** Whole-word, case-sensitive swaps so a voice says a name correctly, e.g. `{ Cece: "See-see" }`. */
  respell?: Readonly<Record<string, string>>;
}

const CURRENCY_NAMES: Readonly<Record<string, string>> = {
  "₱": "pesos",
  $: "dollars",
  "€": "euros",
  "£": "pounds",
  "¥": "yen",
};

const MAGNITUDES: Readonly<Record<string, string>> = {
  k: "thousand",
  m: "million",
  b: "billion",
};

const PER_UNITS: Readonly<Record<string, string>> = {
  mo: "month",
  month: "month",
  yr: "year",
  year: "year",
  wk: "week",
  week: "week",
  day: "day",
  hr: "hour",
  hour: "hour",
};

const ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bw\/\s?/gi, "with "],
  [/\be\.g\.,?/gi, "for example,"],
  [/\bi\.e\.,?/gi, "that is,"],
  [/\betc\./gi, "and so on."],
  [/\bvs\.?(?=\s)/gi, "versus"],
  [/\bapprox\./gi, "approximately"],
  [/\b(\d+)\s?BR\b/g, "$1-bedroom"],
  [/\bsq\.?\s?m\b\.?|\bsqm\b/gi, "square meters"],
  [/\bsq\.?\s?ft\b\.?|\bsqft\b/gi, "square feet"],
];

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function prepareForSpeech(text: string, options: SpokenTextOptions = {}): string {
  let out = text.replace(/\r\n?/g, "\n");

  // Markdown has no sound. Keep the words, drop the marks.
  out = out
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=$|[\s).,!?])/g, "$1$2")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "");

  // A line break is a sentence break when spoken.
  out = out
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => (/[.!?:;,…]$/.test(line) ? line : `${line}.`))
    .join(" ");

  out = out
    // Stop before trailing punctuation so the sentence keeps its full stop.
    .replace(/https?:\/\/\S+?(?=[.,!?;:]?(?:\s|$))/g, "the link")
    .replace(/\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*/gu, "");

  // Money and counts, in the order they are said: "₱48M" is "48 million pesos".
  out = out
    .replace(
      /([₱$€£¥])\s?(\d[\d,]*(?:\.\d+)?)\s?([kmb])?\b/gi,
      (_match, symbol: string, amount: string, magnitude: string | undefined) => {
        const scale = magnitude ? ` ${MAGNITUDES[magnitude.toLowerCase()] ?? ""}` : "";
        return `${amount}${scale} ${CURRENCY_NAMES[symbol] ?? ""}`.trimEnd();
      },
    )
    // Upper case only, so "5m" (metres) and "2b" are left alone.
    .replace(/\b(\d+(?:\.\d+)?)([KMB])\b/g, (_match, amount: string, magnitude: string) =>
      `${amount} ${MAGNITUDES[magnitude.toLowerCase()] ?? ""}`.trimEnd(),
    )
    .replace(/\s?\/\s?(mo|month|yr|year|wk|week|day|hr|hour)\b/gi, (_match, unit: string) =>
      ` per ${PER_UNITS[unit.toLowerCase()] ?? unit}`,
    )
    .replace(/(\d)\s?%/g, "$1 percent")
    .replace(/\s&\s/g, " and ");

  for (const [pattern, spoken] of ABBREVIATIONS) out = out.replace(pattern, spoken);

  out = out
    // "2pm" and "2:30 p.m." both become "2 PM" / "2:30 PM", which every voice reads as a time.
    .replace(
      /\b(\d{1,2})(:\d{2})?\s?([ap])(?:\.m\.|m\b)/gi,
      (_match, hour: string, minutes: string | undefined, half: string) =>
        `${hour}${minutes ?? ""} ${half.toUpperCase()}M`,
    )
    // A dash between numbers is a range. Hyphens are left alone so dates and phone numbers survive.
    .replace(/(\d)\s?[–—]\s?(\d)/g, "$1 to $2")
    // Any other dash or separator is a pause, which a comma gives reliably.
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+-\s+/g, ", ")
    .replace(/\s*[·•|]\s*/g, ", ")
    .replace(/\s*\(([^()]*)\)/g, ", $1,")
    .replace(/["“”«»]/g, "");

  for (const [written, spoken] of Object.entries(options.respell ?? {})) {
    if (written.length === 0) continue;
    out = out.replace(new RegExp(`\\b${escapeRegExp(written)}\\b`, "g"), spoken);
  }

  out = out
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/,(?:\s*,)+/g, ",")
    .replace(/,\s*([.!?])/g, "$1")
    .replace(/([.!?])\1+/g, "$1")
    .replace(/^[,\s]+/, "")
    .trim();
  // A voice drops its pitch at a full stop. Without one the last word sounds cut off.
  return out.length > 0 && !/[.!?…:]$/.test(out) ? `${out}.` : out;
}
