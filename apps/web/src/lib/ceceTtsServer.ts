import { Constants, EdgeTTS } from "@andresaya/edge-tts";
import { prepareForSpeech } from "@cecortex/domain";
import {
  getCeceServerConfig,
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
  return clip.provider.startsWith("openai") && !clip.cacheHit;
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

  const matched =
    probe.profiles.find(
      (p) =>
        p.name.toLowerCase() === requestedVoice.toLowerCase() ||
        p.id === requestedVoice,
    ) ?? probe.profiles[0]!;

  const res = await fetch(`${voiceboxUrl}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "tts-1",
      voice: matched.name,
      input: text,
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return null;
  const arr = new Uint8Array(await res.arrayBuffer());
  if (arr.byteLength < 256) return null;
  return {
    buffer: arr,
    contentType: res.headers.get("content-type") || "audio/wav",
    provider: `voicebox:${matched.name}`,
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
    const edgeVoice = mapToEdgeNeuralVoice(requestedVoice);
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
