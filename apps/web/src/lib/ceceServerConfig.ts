import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export type TtsProviderPreference = "openai" | "elevenlabs" | "voicebox" | "auto";

export const TTS_PROVIDER_PREFERENCES: readonly TtsProviderPreference[] = ["openai", "elevenlabs", "voicebox", "auto"];

/** ElevenLabs' "Sarah", a premade voice every account has; used until another is chosen. */
export const ELEVENLABS_DEFAULT_VOICE_ID = "EXAVITQu4vr4xnSDxMaL";

export interface VoiceboxProfile {
  id: string;
  name: string;
}

export interface CeceRuntimeConfig {
  openAiApiKey: string;
  /** Server-only; empty when ElevenLabs is not set up. */
  elevenLabsApiKey: string;
  openAiModel: string;
  voiceboxUrl: string;
  ttsProvider: TtsProviderPreference;
  voice: string;
}

const globalStore = globalThis as unknown as {
  __ceceRuntimeConfig?: Partial<CeceRuntimeConfig>;
};

function getOverrides(): Partial<CeceRuntimeConfig> {
  if (!globalStore.__ceceRuntimeConfig) {
    globalStore.__ceceRuntimeConfig = {};
  }
  return globalStore.__ceceRuntimeConfig;
}

export function getCeceServerConfig(): CeceRuntimeConfig {
  const overrides = getOverrides();
  const rawKey = (overrides.openAiApiKey ?? process.env.OPENAI_API_KEY ?? "").trim();
  const openAiApiKey =
    rawKey && !rawKey.includes("replace_me") ? rawKey : "";

  const envProvider = process.env.CECE_TTS_PROVIDER;
  const normalizedProvider: TtsProviderPreference =
    overrides.ttsProvider ??
    (envProvider === "voicebox" || envProvider === "auto" || envProvider === "elevenlabs"
      ? envProvider
      : "openai");

  return {
    openAiApiKey,
    elevenLabsApiKey: (process.env.ELEVENLABS_API_KEY ?? "").trim(),
    openAiModel:
      (
        overrides.openAiModel ??
        process.env.OPENAI_MAIN_MODEL ??
        "gpt-5.4-mini"
      ).trim(),
    voiceboxUrl: (
      overrides.voiceboxUrl ??
      process.env.VOICEBOX_URL ??
      "http://127.0.0.1:17493"
    ).replace(/\/+$/, ""),
    ttsProvider: normalizedProvider,
    voice: (overrides.voice ?? process.env.CECE_VOICE ?? "marin").trim(),
  };
}

export function updateCeceServerConfig(
  patch: Partial<CeceRuntimeConfig>,
): CeceRuntimeConfig {
  const overrides = getOverrides();
  if (patch.openAiApiKey !== undefined) {
    overrides.openAiApiKey = patch.openAiApiKey.trim();
  }
  if (patch.openAiModel !== undefined) {
    overrides.openAiModel = patch.openAiModel.trim();
  }
  if (patch.voiceboxUrl !== undefined) {
    overrides.voiceboxUrl = patch.voiceboxUrl.trim().replace(/\/+$/, "");
  }
  if (patch.ttsProvider !== undefined) {
    overrides.ttsProvider = patch.ttsProvider;
  }
  if (patch.voice !== undefined) {
    overrides.voice = patch.voice.trim();
  }
  return getCeceServerConfig();
}

export function maskApiKey(key: string): string | null {
  if (!key || key.length < 10) return null;
  // Only the tail: enough to tell two keys apart, nothing that narrows a guess at the rest.
  return `…${key.slice(-4)}`;
}

export async function persistEnvLocalKey(
  name: string,
  value: string,
): Promise<void> {
  const envPath = path.join(process.cwd(), ".env.local");
  let existing = "";
  try {
    existing = await readFile(envPath, "utf8");
  } catch {
    existing = "";
  }
  const lines = existing
    .split(/\r?\n/)
    .filter((line) => line.length > 0 && !line.startsWith(`${name}=`));
  if (value.trim()) {
    lines.push(`${name}=${value.trim()}`);
  }
  await writeFile(envPath, `${lines.join("\n")}\n`, "utf8");
}

export async function probeVoicebox(voiceboxUrl: string): Promise<{
  reachable: boolean;
  profiles: VoiceboxProfile[];
}> {
  try {
    const res = await fetch(`${voiceboxUrl}/profiles`, {
      method: "GET",
      signal: AbortSignal.timeout(400),
      cache: "no-store",
    });
    if (!res.ok) {
      return { reachable: false, profiles: [] };
    }
    const json = (await res.json()) as unknown;
    const rawList = Array.isArray(json)
      ? json
      : typeof json === "object" &&
          json !== null &&
          Array.isArray((json as { profiles?: unknown[] }).profiles)
        ? (json as { profiles: unknown[] }).profiles
        : [];

    const profiles: VoiceboxProfile[] = rawList
      .map((item) => {
        if (typeof item !== "object" || item === null) return null;
        const rec = item as Record<string, unknown>;
        const id = String(rec.id ?? rec.profile_id ?? rec.name ?? "").trim();
        const name = String(rec.name ?? rec.profile_name ?? id).trim();
        if (!name) return null;
        return { id: id || name, name };
      })
      .filter((p): p is VoiceboxProfile => p !== null);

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
    if (!res.ok) return [];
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
  } catch {
    return [];
  }
}
