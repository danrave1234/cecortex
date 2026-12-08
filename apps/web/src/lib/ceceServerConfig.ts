import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export type TtsProviderPreference = "openai" | "voicebox" | "auto";

export interface VoiceboxProfile {
  id: string;
  name: string;
}

export interface CeceRuntimeConfig {
  openAiApiKey: string;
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
    (envProvider === "voicebox" || envProvider === "auto"
      ? envProvider
      : "openai");

  return {
    openAiApiKey,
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
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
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

export function isLocalhostRequest(request: Request): boolean {
  const host = (request.headers.get("host") ?? "").toLowerCase();
  return (
    host.startsWith("localhost:") ||
    host === "localhost" ||
    host.startsWith("127.0.0.1:") ||
    host === "127.0.0.1"
  );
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
