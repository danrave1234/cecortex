export type TtsProviderPreference = "openai" | "elevenlabs" | "voicebox" | "auto";

/** ElevenLabs' "Sarah", a premade voice every account has; used until another is chosen. */
export const ELEVENLABS_DEFAULT_VOICE_ID = "EXAVITQu4vr4xnSDxMaL";

/** A voice Voicebox can speak with: a saved profile, or a built-in voice such as `kokoro:af_heart`. */
export interface VoiceboxProfile {
  id: string;
  name: string;
  /** The engine that speaks it (kokoro, qwen, chatterbox...). */
  engine: string;
  kind: "profile" | "preset";
  language: string;
}

/** Kokoro's "Heart": small, fast and warm, and built in, so Cece has a voice before any profile exists. */
export const VOICEBOX_DEFAULT_VOICE = "kokoro:af_heart";

export interface CeceRuntimeConfig {
  openAiApiKey: string;
  /** Server-only; empty when ElevenLabs is not set up. */
  elevenLabsApiKey: string;
  openAiModel: string;
  voiceboxUrl: string;
  ttsProvider: TtsProviderPreference;
  /** True when CECE_TTS_PROVIDER names the voice engine, rather than the built-in default applying. */
  ttsProviderChosen: boolean;
  voice: string;
}

/** Read from the environment on every call; nothing at runtime can change it. */
export function getCeceServerConfig(): CeceRuntimeConfig {
  const rawKey = (process.env.OPENAI_API_KEY ?? "").trim();
  const openAiApiKey =
    rawKey && !rawKey.includes("replace_me") ? rawKey : "";

  const envProvider = process.env.CECE_TTS_PROVIDER;
  const normalizedProvider: TtsProviderPreference =
    envProvider === "voicebox" || envProvider === "auto" || envProvider === "elevenlabs"
      ? envProvider
      : "openai";

  return {
    openAiApiKey,
    elevenLabsApiKey: (process.env.ELEVENLABS_API_KEY ?? "").trim(),
    openAiModel: (process.env.OPENAI_MAIN_MODEL ?? "gpt-5.4-mini").trim(),
    voiceboxUrl: (process.env.VOICEBOX_URL ?? "http://127.0.0.1:17493").replace(/\/+$/, ""),
    ttsProvider: normalizedProvider,
    ttsProviderChosen:
      envProvider === "openai" ||
      envProvider === "voicebox" ||
      envProvider === "auto" ||
      envProvider === "elevenlabs",
    voice: (process.env.CECE_VOICE ?? "marin").trim(),
  };
}

export async function probeVoicebox(voiceboxUrl: string): Promise<{
  reachable: boolean;
  profiles: VoiceboxProfile[];
}> {
  // Voicebox runs on a developer's own machine. A deployed server without VOICEBOX_URL would
  // only spend up to 0.8 s on every request finding out it is not there.
  if (process.env.NODE_ENV === "production" && !process.env.VOICEBOX_URL) return { reachable: false, profiles: [] };
  try {
    // Voicebox's OpenAI-style voice list: saved profiles first, then every engine's built-in voices.
    const res = await fetch(`${voiceboxUrl}/v1/audio/voices`, {
      method: "GET",
      signal: AbortSignal.timeout(800),
      cache: "no-store",
    });
    if (!res.ok) {
      return { reachable: false, profiles: [] };
    }
    const json = (await res.json()) as { data?: unknown };
    const rawList = Array.isArray(json.data) ? json.data : [];

    const profiles: VoiceboxProfile[] = rawList
      .map((item) => {
        if (typeof item !== "object" || item === null) return null;
        const rec = item as Record<string, unknown>;
        const id = String(rec.id ?? "").trim();
        const name = String(rec.name ?? id).trim();
        if (!id || !name) return null;
        return {
          id,
          name,
          engine: String(rec.engine ?? ""),
          kind: rec.source === "profile" ? "profile" : "preset",
          language: String(rec.language ?? ""),
        } satisfies VoiceboxProfile;
      })
      .filter((p): p is VoiceboxProfile => p !== null)
      // Cece speaks English.
      .filter((p) => !p.language || p.language.toLowerCase().startsWith("en"));

    return { reachable: true, profiles };
  } catch {
    return { reachable: false, profiles: [] };
  }
}

export function mapToOpenAiVoice(voice: string): string {
  const allowed = new Set([
    "marin",
    "cedar",
    "coral",
    "sage",
    "nova",
    "shimmer",
    "ash",
    "alloy",
    "ballad",
    "echo",
    "fable",
    "onyx",
    "verse",
  ]);
  const v = voice.toLowerCase();
  if (allowed.has(v)) return v;
  return "marin";
}

export function mapToEdgeNeuralVoice(voice: string): string {
  const v = voice.toLowerCase();
  if (v === "cedar" || v === "ash") return "en-US-AndrewMultilingualNeural";
  if (v === "sage") return "en-US-EmmaMultilingualNeural";
  if (v === "nova") return "en-US-AriaNeural";
  return "en-US-AvaMultilingualNeural";
}

export interface ElevenLabsVoice {
  id: string;
  name: string;
  /** Accent, gender and age as ElevenLabs labels them, for the picker. */
  description: string;
}

const voiceListCache = globalThis as unknown as { __ceceElevenVoices?: { at: number; voices: ElevenLabsVoice[] } };

/** The voices this ElevenLabs account can use, cached for five minutes. Empty when unreachable. */
export async function listElevenLabsVoices(apiKey: string): Promise<ElevenLabsVoice[]> {
  if (!apiKey) return [];
  const cached = voiceListCache.__ceceElevenVoices;
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.voices;
  try {
    const res = await fetch("https://api.elevenlabs.io/v1/voices", {
      headers: { "xi-api-key": apiKey },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!res.ok) {
      // ElevenLabs explains a refusal in the body (for example a plan that blocks server use).
      console.error("[elevenlabs] voice list refused", { status: res.status, detail: (await res.text()).slice(0, 300) });
      return [];
    }
    const json = (await res.json()) as { voices?: Array<{ voice_id?: string; name?: string; labels?: Record<string, string> }> };
    const voices = (json.voices ?? [])
      .filter((v) => typeof v.voice_id === "string" && typeof v.name === "string")
      .map((v) => ({
        id: v.voice_id!,
        name: v.name!.split(" - ")[0]!.trim(),
        description: [v.labels?.accent, v.labels?.gender, v.labels?.age].filter(Boolean).join(", "),
      }));
    voiceListCache.__ceceElevenVoices = { at: Date.now(), voices };
    return voices;
  } catch (error) {
    console.error("[elevenlabs] voice list failed", error instanceof Error ? error.message : error);
    return [];
  }
}
