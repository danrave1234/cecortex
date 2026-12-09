import { Constants, EdgeTTS } from "@andresaya/edge-tts";
import {
  ELEVENLABS_USD_MICROS_PER_CHARACTER,
  PAID_VOICE_USD_MICROS_PER_CHARACTER,
  prepareForSpeech,
} from "@cecortex/domain";
import {
  ELEVENLABS_DEFAULT_VOICE_ID,
  getCeceServerConfig,
  VOICEBOX_DEFAULT_VOICE,
  mapToEdgeNeuralVoice,
  mapToOpenAiVoice,
  probeVoicebox,
  type TtsProviderPreference,
} from "./ceceServerConfig";

export interface SynthesizedClip {
  buffer: Uint8Array;
  contentType: string;
  provider: string;
  cacheHit: boolean;
}

/** True when a clip came from a paid voice and was made for this request, so it costs money. */
export function isPaidFreshClip(clip: SynthesizedClip): boolean {
  return (clip.provider.startsWith("openai") || clip.provider.startsWith("elevenlabs")) && !clip.cacheHit;
}

/** Estimated cost of a paid spoken reply, in USD micros. */
export function paidVoiceCostMicros(provider: string, characters: number): number {
  const rate = provider.startsWith("elevenlabs") ? ELEVENLABS_USD_MICROS_PER_CHARACTER : PAID_VOICE_USD_MICROS_PER_CHARACTER;
  return Math.max(0, characters) * rate;
}

/** OpenAI's voice names; anything else stored as the voice is taken to be an ElevenLabs voice id. */
const OPENAI_VOICE_NAMES = new Set([
  "marin", "cedar", "coral", "sage", "nova", "shimmer", "ash", "alloy", "ballad", "echo", "fable", "onyx", "verse",
]);

async function synthesizeElevenLabs(
  apiKey: string,
  text: string,
  requestedVoice: string,
): Promise<Omit<SynthesizedClip, "cacheHit"> | null> {
  if (!apiKey) return null;
  const voiceId = /^[A-Za-z0-9]{16,32}$/.test(requestedVoice) && !OPENAI_VOICE_NAMES.has(requestedVoice.toLowerCase())
    ? requestedVoice
    : ELEVENLABS_DEFAULT_VOICE_ID;
  // Flash is ElevenLabs' low-latency model, the one meant for live conversation.
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: "eleven_flash_v2_5" }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!res.ok) {
    console.error("[elevenlabs] speech refused", { status: res.status, detail: (await res.text()).slice(0, 300) });
    return null;
  }
  const arr = new Uint8Array(await res.arrayBuffer());
  if (arr.byteLength < 256) return null;
  return { buffer: arr, contentType: "audio/mpeg", provider: `elevenlabs-flash:${voiceId}` };
}

export type LabProvider = "openai" | "elevenlabs" | "edge" | "voicebox";

export interface LabResult {
  provider: LabProvider;
  voice: string;
  ok: boolean;
  /** Milliseconds from sending the request to having the whole clip. */
  ms: number;
  bytes: number;
  contentType: string | null;
  audioBase64: string | null;
  servedBy: string | null;
}

/**
 * Speaks one line with one named engine and voice, without the cache or fallbacks, timing it.
 * Used by the admin voice lab to compare engines side by side.
 */
export async function synthesizeForLab(provider: LabProvider, text: string, voice: string): Promise<LabResult> {
  const cfg = getCeceServerConfig();
  const line = prepareForSpeech(text).slice(0, 600);
  const plain = prepareForSpeech(text, { respell: { Cece: "See-see" } }).slice(0, 600);
  const started = performance.now();
  let clip: Omit<SynthesizedClip, "cacheHit"> | null = null;
  try {
    if (provider === "openai") clip = await synthesizeOpenAi(cfg.openAiApiKey, line, voice);
    else if (provider === "elevenlabs") clip = await synthesizeElevenLabs(cfg.elevenLabsApiKey, plain, voice);
    else if (provider === "voicebox") clip = await synthesizeVoicebox(cfg.voiceboxUrl, plain, voice);
    else clip = await synthesizeEdgeFallback(plain, voice);
  } catch {
    clip = null;
  }
  const ms = Math.round(performance.now() - started);
  return {
    provider,
    voice,
    ok: clip !== null,
    ms,
    bytes: clip?.buffer.byteLength ?? 0,
    contentType: clip?.contentType ?? null,
    audioBase64: clip ? Buffer.from(clip.buffer).toString("base64") : null,
    servedBy: clip?.provider ?? null,
  };
}

const globalCache = globalThis as unknown as {
  __ceceTtsCache?: Map<string, Omit<SynthesizedClip, "cacheHit">>;
};

function getCache() {
  if (!globalCache.__ceceTtsCache) {
    globalCache.__ceceTtsCache = new Map();
  }
  return globalCache.__ceceTtsCache;
}

function setCachedClip(key: string, clip: Omit<SynthesizedClip, "cacheHit">) {
  const cache = getCache();
  if (cache.size >= 40) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, clip);
}

async function synthesizeVoicebox(
  voiceboxUrl: string,
  text: string,
  requestedVoice: string,
): Promise<Omit<SynthesizedClip, "cacheHit"> | null> {
  const probe = await probeVoicebox(voiceboxUrl);
  if (!probe.reachable || probe.profiles.length === 0) return null;

  const wanted = requestedVoice.toLowerCase();
  const matched =
    probe.profiles.find((p) => p.id === requestedVoice || p.name.toLowerCase() === wanted) ??
    // A saved profile (for example a cloned "Cece") beats the built-in voices.
    probe.profiles.find((p) => p.kind === "profile") ??
    probe.profiles.find((p) => p.id === VOICEBOX_DEFAULT_VOICE) ??
    probe.profiles[0]!;

  const res = await fetch(`${voiceboxUrl}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      // OpenAI's model id means "this voice's own engine" to Voicebox.
      model: "tts-1",
      voice: matched.id,
      input: text,
      response_format: "mp3",
    }),
    // The first request after Voicebox starts loads the model onto the GPU, which takes a while.
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) return null;
  const arr = new Uint8Array(await res.arrayBuffer());
  if (arr.byteLength < 256) return null;
  return {
    buffer: arr,
    contentType: res.headers.get("content-type") || "audio/mpeg",
    provider: `voicebox-${matched.engine || "local"}:${matched.name}`,
  };
}

async function synthesizeOpenAi(
  apiKey: string,
  text: string,
  requestedVoice: string,
): Promise<Omit<SynthesizedClip, "cacheHit"> | null> {
  if (!apiKey) return null;
  const voice = mapToOpenAiVoice(requestedVoice);

  const attempt = async (model: "gpt-4o-mini-tts" | "tts-1-hd") => {
    const payload: Record<string, unknown> = {
      model,
      voice,
      input: text,
      response_format: "mp3",
      speed: 1.04,
    };
    if (model === "gpt-4o-mini-tts") {
      payload.instructions =
        'Pronounce "Cece" naturally as "See-see". Speak warmly, naturally, and conversationally like a thoughtful, calm human executive assistant. Keep pacing effortless and never robotic.';
    }
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const arr = new Uint8Array(await res.arrayBuffer());
    if (arr.byteLength < 256) return null;
    return {
      buffer: arr,
      contentType: "audio/mpeg",
      provider: `openai-${model}:${voice}`,
    };
  };

  return (await attempt("gpt-4o-mini-tts")) ?? (await attempt("tts-1-hd"));
}

async function synthesizeEdgeFallback(
  text: string,
  requestedVoice: string,
): Promise<Omit<SynthesizedClip, "cacheHit"> | null> {
  try {
    // A full Edge voice name (the voice lab passes these) is used as given.
    const edgeVoice = /Neural$/.test(requestedVoice) ? requestedVoice : mapToEdgeNeuralVoice(requestedVoice);
    const tts = new EdgeTTS();
    const result = await Promise.race([
      tts.generate(text, edgeVoice, {
        rate: "+4%",
        outputFormat: Constants.OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3,
        timeout: 4500,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Edge TTS timeout")), 5000),
      ),
    ]);
    return {
      buffer: new Uint8Array(result.audio),
      contentType: "audio/mpeg",
      provider: `edge-neural:${edgeVoice}`,
    };
  } catch {
    return null;
  }
}

export async function synthesizeCeceSpeech(
  rawText: string,
  opts: {
    voice?: string;
    provider?: TtsProviderPreference;
    /** False on plans without paid voices: only the local Voicebox and the free Edge voice are used. */
    allowPaid?: boolean;
  } = {},
): Promise<SynthesizedClip | null> {
  const text = prepareForSpeech(rawText).slice(0, 600);
  if (!text) return null;
  // OpenAI's voice is told how to say her name. Local and free voices are not, so for them it is spelled out.
  const plainVoiceText = prepareForSpeech(rawText, { respell: { Cece: "See-see" } }).slice(0, 600);

  const cfg = getCeceServerConfig();
  const providerPref = opts.provider ?? cfg.ttsProvider;
  const voice = (opts.voice ?? cfg.voice).trim() || "marin";

  const allowPaid = opts.allowPaid !== false;
  const cacheKey = `${providerPref}:${voice}:${allowPaid && cfg.openAiApiKey ? "k1" : "k0"}:${text}`;
  const cached = getCache().get(cacheKey);
  if (cached) {
    return { ...cached, cacheHit: true };
  }

  let clip: Omit<SynthesizedClip, "cacheHit"> | null = null;

  if (!allowPaid) {
    clip = await synthesizeVoicebox(cfg.voiceboxUrl, plainVoiceText, voice).catch(() => null);
  } else if (providerPref === "elevenlabs") {
    // ElevenLabs reads her name from the respelt text; OpenAI is the backup when it fails.
    clip =
      (await synthesizeElevenLabs(cfg.elevenLabsApiKey, plainVoiceText, voice).catch(() => null)) ??
      (await synthesizeOpenAi(cfg.openAiApiKey, text, voice).catch(() => null));
  } else if (providerPref === "voicebox" || providerPref === "auto") {
    clip =
      (await synthesizeVoicebox(cfg.voiceboxUrl, plainVoiceText, voice).catch(() => null)) ??
      (await synthesizeOpenAi(cfg.openAiApiKey, text, voice).catch(() => null));
  } else {
    // Primary reliable path: OpenAI gpt-4o-mini-tts (Marin / Cedar / Coral / Sage)
    clip = await synthesizeOpenAi(cfg.openAiApiKey, text, voice).catch(() => null);
  }

  // Only fall back to Edge if no OpenAI key is configured or OpenAI failed
  if (!clip) {
    clip = await synthesizeEdgeFallback(plainVoiceText, voice);
  }

  if (!clip) return null;
  setCachedClip(cacheKey, clip);
  return { ...clip, cacheHit: false };
}
