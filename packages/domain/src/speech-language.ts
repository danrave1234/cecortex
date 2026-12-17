/**
 * The language a workspace speaks to Cece in, and what each speech-to-text service is told about
 * it. One setting decides it for every path (browser recognition, uploaded clips, streamed
 * speech), so the paths cannot disagree.
 *
 * "fil" is Filipino with English mixed in (Taglish), which is how most Filipino owners talk. The
 * codes below follow each provider's documentation as read on 16 December 2026:
 * - ElevenLabs Scribe lists Filipino as "fil" and does not translate, so mixed speech is written
 *   as it was said.
 * - OpenAI's transcription docs do not list Tagalog, so in Taglish mode no language is sent and a
 *   Taglish prompt steers spelling instead. A prompt "should match the audio language".
 * - Browser recognition uses "fil-PH". The on-device speech packs are English only, so the wake
 *   phrase and anything that must stay on the device keep "en-US".
 *
 * Which provider writes Taglish best is unmeasured; `scripts/compare-transcription.mjs` compares
 * them on real recordings.
 */

export const SPEECH_LANGUAGES = ["en", "fil"] as const;
export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number];

export function isSpeechLanguage(value: unknown): value is SpeechLanguage {
  return typeof value === "string" && (SPEECH_LANGUAGES as readonly string[]).includes(value);
}

export interface SpeechLanguageProfile {
  /** `SpeechRecognition.lang` for recognition that may use the browser's server. */
  browserLang: string;
  /** The OpenAI and Voicebox `language` field, or undefined to let the model detect it. */
  transcriptionLanguage: string | undefined;
  /** Words the transcriber should expect, written in the language the user speaks. */
  transcriptionPrompt: string;
  /** ElevenLabs Scribe `language_code`. */
  elevenLabsLanguage: string;
}

const PROFILES: Record<SpeechLanguage, SpeechLanguageProfile> = {
  en: {
    browserLang: "en-US",
    // Fixed, because without it fast or clipped English is sometimes guessed as another language.
    transcriptionLanguage: "en",
    transcriptionPrompt: "Hey Cece. Cece, what's waiting? Approve, hold, remember.",
    elevenLabsLanguage: "en",
  },
  fil: {
    browserLang: "fil-PH",
    transcriptionLanguage: undefined,
    transcriptionPrompt:
      "Hey Cece. Cece, ano ang naghihintay? I-follow up mo si Ana bukas ng umaga. Magkano pa ang balance ng order? Sige, i-send mo na.",
    elevenLabsLanguage: "fil",
  },
};

/** What each speech service is told for a workspace's language; English when it is unknown. */
export function speechLanguageProfile(language: unknown): SpeechLanguageProfile {
  return PROFILES[isSpeechLanguage(language) ? language : "en"];
}

/**
 * A transcript reduced to the words that matter for comparing it with what was said: lower case,
 * punctuation and hyphens dropped ("i-send" and "isend" are the same word), runs of space
 * collapsed. Filipino spelling varies, so this is deliberately forgiving about form.
 */
export function wordsForComparison(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, "")
    .replace(/-/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Word error rate: the fewest words substituted, inserted or deleted to turn the transcript into
 * the reference, divided by the number of reference words. 0 is perfect. An empty reference
 * scores 0 for an empty transcript and 1 otherwise, so a hallucination on silence still counts.
 */
export function wordErrorRate(reference: string, transcript: string): number {
  const ref = wordsForComparison(reference);
  const hyp = wordsForComparison(transcript);
  if (ref.length === 0) return hyp.length === 0 ? 0 : 1;
  let previous = Array.from({ length: hyp.length + 1 }, (_, j) => j);
  for (let i = 1; i <= ref.length; i++) {
    const current = [i];
    for (let j = 1; j <= hyp.length; j++) {
      const substitution = previous[j - 1]! + (ref[i - 1] === hyp[j - 1] ? 0 : 1);
      current[j] = Math.min(substitution, previous[j]! + 1, current[j - 1]! + 1);
    }
    previous = current;
  }
  return previous[hyp.length]! / ref.length;
}
