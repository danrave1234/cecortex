import { redactSensitive, TURN_EXTRA_LIMITS } from "@cecortex/domain";
import type { WorkspaceNote } from "./workspaceNotes";

const filler = new Set(
  "the and for this that what when where who how are can did have about with from please show tell give need should could would your our you mga ang ano yung para natin akong ko saan paano explain improve my notes note noted saved recent latest last list read".split(
    " ",
  ),
);
function words(text: string) {
  return new Set(
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((x) => x.length >= 3 && !filler.has(x)) ?? [],
  );
}

// Retain the opening (often an approval status) when matching further down.
// Scrub before slicing so a boundary cannot separate a secret from its label.
function passage(text: string, query: Set<string>, title: Set<string>) {
  const limit = TURN_EXTRA_LIMITS.noteChars;
  const body = redactSensitive(text).redacted.trim();
  const lead = body.slice(0, 90) + " … ";
  const width = limit - lead.length;
  const stride = Math.floor(width / 2);
  let best = { body: "", score: -1 };
  function consider(excerpt: string) {
    const terms = words(excerpt);
    let score = 0;
    for (const term of terms) if (query.has(term)) score += title.has(term) ? 1 : 2;
    if (score > best.score) best = { body: excerpt, score };
  }
  consider(body.slice(0, limit));
  if (query.size && body.length > limit) {
    for (let end = limit + stride; ; end += stride) {
      const stop = Math.min(end, body.length);
      consider(lead + body.slice(stop - width, stop));
      if (stop === body.length) break;
    }
  }
  return best;
}

export function noteTimestamp(note: WorkspaceNote) {
  for (const value of [note.updatedAt, note.createdAt]) {
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return null;
}

// Prefer the latest saved revision before scoring. A correction can remove the query term entirely.
export function turnNotes(message: string, notes: readonly WorkspaceNote[]) {
  const query = words(message);
  const browse = /\b(notes?|noted|sinulat|tala)\b/i.test(message) && query.size === 0;
  if (!query.size && !browse) return [];
  const seen = new Set<string>();
  const ids = new Set<string>();
  return [...notes]
    .sort((a, b) => (noteTimestamp(b) ?? 0) - (noteTimestamp(a) ?? 0))
    .flatMap((note) => {
      if (note.id && ids.has(note.id)) return [];
      if (note.id) ids.add(note.id);
      const title = redactSensitive(note.title).redacted.slice(0, 80);
      const terms = words(title);
      const hit = passage(note.body, query, terms);
      const key = JSON.stringify([title.trim(), hit.body]);
      if (seen.has(key)) return [];
      seen.add(key);
      let score = hit.score;
      for (const term of terms) if (query.has(term)) score += 3;
      return score || browse ? [{ note: { ...note, title, body: hit.body }, score }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((item) => item.note);
}
