// Compares speech-to-text services on real recordings of people talking to Cece, so the choice of
// provider for Taglish rests on measured accuracy instead of vendor claims.
//
// Usage (from the repository root, after `pnpm --filter @cecortex/domain build`):
//
//   node scripts/compare-transcription.mjs <folder> [--only name,name]
//
// <folder> holds the recordings and a `references.tsv` with one line per clip:
//   <file name><TAB><exactly what was said, as the speaker would write it>
//
// Keys come from the environment, never from a file: OPENAI_API_KEY, ELEVENLABS_API_KEY and
// SONIOX_API_KEY. A provider without its key is skipped. Every clip is sent to each provider that
// runs, so record only people who agreed to it, and avoid private details.
//
// It prints each provider's word error rate (lower is better), failures, time per clip and cost,
// and writes the full results next to the recordings.

import { readFile, readdir, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { wordErrorRate } from "../packages/domain/dist/index.js";

const TAGLISH_PROMPT =
  "Hey Cece. Cece, ano ang naghihintay? I-follow up mo si Ana bukas ng umaga. Magkano pa ang balance ng order? Sige, i-send mo na.";
const ENGLISH_PROMPT = "Hey Cece. Cece, what's waiting? Approve, hold, remember.";
const TIMEOUT_MS = 60_000;
const AUDIO_TYPES = {
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".webm": "audio/webm",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

/**
 * US dollars per hour of audio, or null where no price was confirmed. Sources, read December 2026:
 * OpenAI gpt-4o-mini-transcribe as CeCortex charges it (SERVER_LISTENING_USD_MICROS_PER_SECOND);
 * Soniox async at $0.10 per hour (soniox.com/pricing). ElevenLabs batch and gpt-transcribe prices
 * were not confirmed.
 */
const PRICE_PER_HOUR = { openai_mini: 0.18, soniox: 0.1 };

async function openAi(file, { model, language, prompt }) {
  const form = new FormData();
  form.append("file", file.blob, file.name);
  form.append("model", model);
  if (language) form.append("language", language);
  form.append("prompt", prompt);
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).text ?? "";
}

async function elevenLabs(file, { model, language, secondary = [] }) {
  const form = new FormData();
  form.append("file", file.blob, file.name);
  form.append("model_id", model);
  form.append("language_code", language);
  // A list is sent as the same field repeated (ElevenLabs speech-to-text docs).
  for (const code of secondary) form.append("secondary_language_codes", code);
  const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).text ?? "";
}

/** Soniox's async flow: upload, create, wait, read, then delete both so nothing is kept there. */
async function soniox(file) {
  const base = "https://api.soniox.com/v1";
  const headers = { Authorization: `Bearer ${process.env.SONIOX_API_KEY}` };
  const call = async (path, init = {}) => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { ...headers, ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Soniox ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json();
  };
  const form = new FormData();
  form.append("file", file.blob, file.name);
  const uploaded = await call("/files", { method: "POST", body: form });
  let transcriptionId = null;
  try {
    const created = await call("/transcriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "stt-async-v6", file_id: uploaded.id, language_hints: ["tl", "en"] }),
    });
    transcriptionId = created.id;
    const deadline = Date.now() + TIMEOUT_MS;
    for (;;) {
      const status = await call(`/transcriptions/${transcriptionId}`);
      if (status.status === "completed") break;
      if (status.status === "error") throw new Error(`Soniox: ${status.error_message ?? "transcription failed"}`);
      if (Date.now() > deadline) throw new Error("Soniox: timed out");
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return (await call(`/transcriptions/${transcriptionId}/transcript`)).text ?? "";
  } finally {
    if (transcriptionId) await call(`/transcriptions/${transcriptionId}`, { method: "DELETE" }).catch(() => {});
    await call(`/files/${uploaded.id}`, { method: "DELETE" }).catch(() => {});
  }
}

/** Each configuration compared. The first two are what CeCortex sends today in each mode. */
const PROVIDERS = [
  {
    name: "openai-english",
    key: "OPENAI_API_KEY",
    price: PRICE_PER_HOUR.openai_mini,
    note: "CeCortex today, English mode",
    run: (f) => openAi(f, { model: "gpt-4o-mini-transcribe", language: "en", prompt: ENGLISH_PROMPT }),
  },
  {
    name: "openai-taglish",
    key: "OPENAI_API_KEY",
    price: PRICE_PER_HOUR.openai_mini,
    note: "CeCortex today, Taglish mode",
    run: (f) => openAi(f, { model: "gpt-4o-mini-transcribe", prompt: TAGLISH_PROMPT }),
  },
  {
    name: "openai-gpt-transcribe",
    key: "OPENAI_API_KEY",
    price: null,
    note: "OpenAI's recommended successor; the older models shut down 26 Feb 2027",
    run: (f) => openAi(f, { model: "gpt-transcribe", prompt: TAGLISH_PROMPT }),
  },
  {
    name: "elevenlabs-v2-fil",
    key: "ELEVENLABS_API_KEY",
    price: null,
    note: "Batch twin of CeCortex's Taglish streaming",
    run: (f) => elevenLabs(f, { model: "scribe_v2", language: "fil" }),
  },
  {
    name: "elevenlabs-v3-fil-en",
    key: "ELEVENLABS_API_KEY",
    price: null,
    note: "Filipino with English as a second language",
    run: (f) => elevenLabs(f, { model: "scribe_v3", language: "fil", secondary: ["en"] }),
  },
  {
    name: "soniox-v6",
    key: "SONIOX_API_KEY",
    price: PRICE_PER_HOUR.soniox,
    note: "Claims Tagalog-English switching; Tagalog support not confirmed in its docs",
    run: soniox,
  },
];

/** Seconds of audio in a 16-bit PCM WAV file, or null for other formats. */
function wavSeconds(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 44 || String.fromCharCode(...bytes.subarray(0, 4)) !== "RIFF") return null;
  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") byteRate = view.getUint32(offset + 16, true);
    if (id === "data") return byteRate ? size / byteRate : null;
    offset += 8 + size + (size % 2);
  }
  return null;
}

async function loadClips(folder) {
  const tsv = await readFile(join(folder, "references.tsv"), "utf8").catch(() => {
    throw new Error(`No references.tsv in ${folder}. Add one line per clip: <file name><TAB><what was said>.`);
  });
  const present = new Set(await readdir(folder));
  const clips = [];
  for (const [lineNo, line] of tsv.split(/\r?\n/).entries()) {
    if (!line.trim() || line.startsWith("#")) continue;
    const tab = line.indexOf("\t");
    const name = tab > 0 ? line.slice(0, tab).trim() : "";
    const reference = tab > 0 ? line.slice(tab + 1).trim() : "";
    const type = AUDIO_TYPES[extname(name).toLowerCase()];
    if (!name || !reference)
      throw new Error(`references.tsv line ${lineNo + 1}: expected <file name><TAB><what was said>.`);
    if (!present.has(name)) throw new Error(`references.tsv line ${lineNo + 1}: ${name} is not in the folder.`);
    if (!type)
      throw new Error(
        `references.tsv line ${lineNo + 1}: ${name} is not a ${Object.keys(AUDIO_TYPES).join(", ")} file.`,
      );
    const bytes = new Uint8Array(await readFile(join(folder, name)));
    clips.push({
      name,
      reference,
      blob: new Blob([bytes], { type }),
      seconds: type === "audio/wav" ? wavSeconds(bytes) : null,
    });
  }
  if (clips.length === 0) throw new Error("references.tsv lists no clips.");
  return clips;
}

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const pct = (value) => (value === null ? "-" : `${(value * 100).toFixed(1)}%`);

async function main() {
  const args = process.argv.slice(2);
  const folder = args.find((a) => !a.startsWith("--"));
  const onlyIndex = args.indexOf("--only");
  const only = onlyIndex >= 0 ? new Set((args[onlyIndex + 1] ?? "").split(",").filter(Boolean)) : null;
  if (!folder) {
    console.error("Usage: node scripts/compare-transcription.mjs <folder> [--only name,name]");
    console.error(`Providers: ${PROVIDERS.map((p) => p.name).join(", ")}`);
    process.exit(2);
  }
  const clips = await loadClips(folder);
  const providers = PROVIDERS.filter((p) => (!only || only.has(p.name)) && process.env[p.key]);
  const skipped = PROVIDERS.filter((p) => (!only || only.has(p.name)) && !process.env[p.key]);
  if (providers.length === 0) {
    console.error("No provider can run: set OPENAI_API_KEY, ELEVENLABS_API_KEY or SONIOX_API_KEY in the environment.");
    process.exit(2);
  }
  for (const p of skipped) console.log(`Skipping ${p.name}: ${p.key} is not set.`);

  const results = [];
  for (const provider of providers) {
    for (const clip of clips) {
      const started = Date.now();
      try {
        const text = await provider.run(clip);
        results.push({
          provider: provider.name,
          clip: clip.name,
          reference: clip.reference,
          text,
          wer: wordErrorRate(clip.reference, text),
          ms: Date.now() - started,
        });
      } catch (error) {
        results.push({
          provider: provider.name,
          clip: clip.name,
          reference: clip.reference,
          error: String(error.message ?? error),
          ms: Date.now() - started,
        });
      }
      process.stdout.write(".");
    }
  }
  process.stdout.write("\n\n");

  const knownSeconds = clips.every((c) => c.seconds !== null) ? clips.reduce((sum, c) => sum + c.seconds, 0) : null;
  const rows = providers.map((p) => {
    const mine = results.filter((r) => r.provider === p.name);
    const ok = mine.filter((r) => !r.error);
    // Only clips that came back are charged.
    const okSeconds =
      knownSeconds === null ? null : ok.reduce((sum, r) => sum + clips.find((c) => c.name === r.clip).seconds, 0);
    const cost = p.price !== null && okSeconds !== null ? (p.price * okSeconds) / 3600 : null;
    return {
      provider: p.name,
      "word error": pct(mean(ok.map((r) => r.wer))),
      "worst clip": pct(ok.length ? Math.max(...ok.map((r) => r.wer)) : null),
      failed: `${mine.length - ok.length}/${mine.length}`,
      "ms per clip": Math.round(mean(mine.map((r) => r.ms)) ?? 0),
      "cost (USD)": cost === null ? "unknown" : cost.toFixed(4),
      note: p.note,
    };
  });
  console.table(rows);
  console.log(
    `${clips.length} clips${knownSeconds === null ? "; cost needs WAV clips for their length" : `, ${knownSeconds.toFixed(1)} s of audio`}.`,
  );

  const out = join(folder, `comparison-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(out, JSON.stringify({ clips: clips.length, seconds: knownSeconds, summary: rows, results }, null, 2));
  console.log(`Every transcript is in ${basename(out)}.`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
