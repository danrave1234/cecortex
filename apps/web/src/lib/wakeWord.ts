export interface WakeParseResult {
  matched: boolean;
  commandAfterWake: string;
}

const PREFIXED_WAKE_REGEX =
  /\b(?:hey|hi|hello|ok|okay|yo|aye|ey|hay)[\s,.'"-]+(?:cece|cici|sisi|sissy|sissi|sisy|sis|ceci|cecy|cesi|sese|seese|zizi|zeze|stacy|stacie|susie|suzie|cc|c[\s,.-]*c\.?|see[\s,.-]*see|sea[\s,.-]*sea|cee[\s,.-]*cee|si[\s,.-]*si|ce[\s,.-]*ce|cecelia|cecilia|siri)(?!\w)/i;

const STANDALONE_SHORT_WAKE_REGEX =
  /^(?:hey|hi|ok|okay)[\s,.'"-]+see[.!?]*$/i;

const DIRECT_WAKE_REGEX =
  /^(?:cece|cici|sisi|sissy|sissi|sisy|ceci|cecy|cee[\s,.-]*cee|see[\s,.-]*see|si[\s,.-]*si|c[\s,.-]*c\.?)(?:[\s,!?.:-]+(.*))?$/i;

const PHONETIC_CECE_REGEX =
  /\b(?:sisi|sissy|sissi|sisy|cici|ceci|cecy|cee[\s,.-]*cee|see[\s,.-]*see|sea[\s,.-]*sea|si[\s,.-]*si|ce[\s,.-]*ce|c\.\s*c\.?)(?!\w)/gi;

function stripDiacritics(raw: string): string {
  return raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Normalizes common STT phonetic spellings ("Hey, Sisi." -> "Hey Cece")
 * so transcripts and captions always display Cece's real name cleanly.
 */
export function normalizeCeceTranscript(raw: string): string {
  return stripDiacritics(raw)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(PHONETIC_CECE_REGEX, "Cece")
    .replace(/\b(hey|hi|ok|okay),+\s+(Cece)\b/gi, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Detects "Hey Cece" (including punctuated / phonetic STT outputs like "Hey, Sisi.")
 * and extracts any trailing command spoken in the same breath.
 */
export function parseWakeUtterance(rawTranscript: string): WakeParseResult {
  const normalized = stripDiacritics(rawTranscript)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) {
    return { matched: false, commandAfterWake: "" };
  }

  const prefixed = PREFIXED_WAKE_REGEX.exec(normalized);
  if (prefixed && prefixed.index !== undefined) {
    const after = normalized
      .slice(prefixed.index + prefixed[0].length)
      .replace(/^[\s,.:;!?-]+/, "")
      .replace(/^[.!?]+$/, "")
      .trim();
    return { matched: true, commandAfterWake: normalizeCeceTranscript(after) };
  }

  if (STANDALONE_SHORT_WAKE_REGEX.test(normalized)) {
    return { matched: true, commandAfterWake: "" };
  }

  const direct = DIRECT_WAKE_REGEX.exec(normalized);
  if (direct) {
    const after = (direct[1] ?? "")
      .replace(/^[\s,.:;!?-]+/, "")
      .replace(/^[.!?]+$/, "")
      .trim();
    return { matched: true, commandAfterWake: normalizeCeceTranscript(after) };
  }

  return { matched: false, commandAfterWake: "" };
}
