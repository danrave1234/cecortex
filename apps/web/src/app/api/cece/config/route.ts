import { isLoopbackUrl } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { isAdminEmail } from "../../../../lib/admin/access";
import { authorizeCeceRequest, isLocalDevelopment, isVoiceName } from "../../../../lib/ceceAccess";
import { CHAT_MODELS } from "../../../../lib/workspaceSettings";
import {
  getCeceServerConfig,
  maskApiKey,
  persistEnvLocalKey,
  probeVoicebox,
  updateCeceServerConfig,
  listElevenLabsVoices,
  TTS_PROVIDER_PREFERENCES,
  type TtsProviderPreference,
} from "../../../../lib/ceceServerConfig";

export const runtime = "nodejs";

const ALLOWED_MODELS = new Set<string>(CHAT_MODELS);

/** The shape of a provider key: no spaces or line breaks, so it cannot add a line to the env file it is saved in. */
const API_KEY_SHAPE = /^[A-Za-z0-9_-]{20,256}$/;

export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;
  return describeConfig(isAdminEmail(access.user.email));
}

/** The server's voice services and defaults. Key details are for admins only. */
async function describeConfig(admin: boolean) {
  const cfg = getCeceServerConfig();
  const [voicebox, elevenLabsVoices] = await Promise.all([
    probeVoicebox(cfg.voiceboxUrl),
    listElevenLabsVoices(cfg.elevenLabsApiKey),
  ]);

  const activeVoiceProvider =
    cfg.ttsProvider === "voicebox" && voicebox.reachable
      ? "voicebox"
      : cfg.ttsProvider === "elevenlabs" && cfg.elevenLabsApiKey
        ? "elevenlabs"
        : cfg.openAiApiKey
        ? "openai"
        : voicebox.reachable
          ? "voicebox"
          : "edge-neural";

  return NextResponse.json({
    hasOpenAiKey: Boolean(cfg.openAiApiKey),
    maskedKey: admin ? maskApiKey(cfg.openAiApiKey) : "",
    model: cfg.openAiModel,
    ttsProvider: cfg.ttsProvider,
    activeVoiceProvider,
    voice: cfg.voice,
    elevenlabs: {
      configured: Boolean(cfg.elevenLabsApiKey),
      voices: elevenLabsVoices.slice(0, 24),
    },
    voicebox: {
      url: cfg.voiceboxUrl,
      reachable: voicebox.reachable,
      profiles: voicebox.profiles,
    },
  });
}

export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;
  // Changing the server-wide key, model or voice service is an admin action on a development
  // machine; a deployed server takes them from its environment. Workspaces choose their own
  // voice and model through /api/cece/workspace-settings.
  if (!isLocalDevelopment(request) || !isAdminEmail(access.user.email)) {
    return NextResponse.json(
      { error: "Configuration can only be changed on a local development server." },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body.openAiApiKey === "string") {
    const trimmed = body.openAiApiKey.trim();
    if (trimmed.length > 0) {
      if (!API_KEY_SHAPE.test(trimmed)) {
        return NextResponse.json({ error: "That does not look like an API key." }, { status: 400 });
      }
      try {
        const verify = await fetch("https://api.openai.com/v1/models", {
          headers: { Authorization: `Bearer ${trimmed}` },
          signal: AbortSignal.timeout(6000),
        });
        if (!verify.ok) {
          return NextResponse.json(
            {
              error:
                verify.status === 401
                  ? "OpenAI rejected that API key (401 Unauthorized)."
                  : `OpenAI key check returned HTTP ${verify.status}.`,
            },
            { status: 400 },
          );
        }
      } catch {
        return NextResponse.json(
          { error: "Could not reach OpenAI to verify the key." },
          { status: 502 },
        );
      }

      updateCeceServerConfig({ openAiApiKey: trimmed, ttsProvider: "openai" });
      try {
        await persistEnvLocalKey("OPENAI_API_KEY", trimmed);
      } catch {
        // Runtime memory still holds the verified key.
      }
    }
  }

  if (typeof body.model === "string" && ALLOWED_MODELS.has(body.model.trim())) {
    const nextModel = body.model.trim();
    updateCeceServerConfig({ openAiModel: nextModel });
    try {
      await persistEnvLocalKey("OPENAI_MAIN_MODEL", nextModel);
    } catch {
      // ignore disk write failure
    }
  }

  const allowedProviders = new Set<TtsProviderPreference>(TTS_PROVIDER_PREFERENCES);
  if (
    typeof body.ttsProvider === "string" &&
    allowedProviders.has(body.ttsProvider as TtsProviderPreference)
  ) {
    updateCeceServerConfig({
      ttsProvider: body.ttsProvider as TtsProviderPreference,
    });
  }

  if (isVoiceName(body.voice)) {
    updateCeceServerConfig({ voice: body.voice.trim() });
  }

  // The server calls this address itself, so it must stay on this machine or it becomes a way to reach other hosts.
  if (typeof body.voiceboxUrl === "string" && body.voiceboxUrl.trim()) {
    if (!isLoopbackUrl(body.voiceboxUrl)) {
      return NextResponse.json({ error: "The voice service address must be on this machine." }, { status: 400 });
    }
    updateCeceServerConfig({ voiceboxUrl: body.voiceboxUrl.trim() });
  }

  return describeConfig(true);
}
