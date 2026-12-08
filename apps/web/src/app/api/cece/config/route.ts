import { NextResponse } from "next/server";
import {
  getCeceServerConfig,
  isLocalhostRequest,
  maskApiKey,
  persistEnvLocalKey,
  probeVoicebox,
  updateCeceServerConfig,
  type TtsProviderPreference,
} from "../../../../lib/ceceServerConfig";

export const runtime = "nodejs";

const ALLOWED_MODELS = new Set([
  "gpt-5.4-mini",
  "gpt-5.4",
  "gpt-5.5",
  "gpt-5.5-pro",
  "gpt-4.1-mini",
  "gpt-4.1",
]);

export async function GET() {
  const cfg = getCeceServerConfig();
  const voicebox = await probeVoicebox(cfg.voiceboxUrl);

  const activeVoiceProvider =
    cfg.ttsProvider === "voicebox" && voicebox.reachable
      ? "voicebox"
      : cfg.openAiApiKey
        ? "openai"
        : voicebox.reachable
          ? "voicebox"
          : "edge-neural";

  return NextResponse.json({
    hasOpenAiKey: Boolean(cfg.openAiApiKey),
    maskedKey: maskApiKey(cfg.openAiApiKey),
    model: cfg.openAiModel,
    ttsProvider: cfg.ttsProvider,
    activeVoiceProvider,
    voice: cfg.voice,
    voicebox: {
      url: cfg.voiceboxUrl,
      reachable: voicebox.reachable,
      profiles: voicebox.profiles,
    },
  });
}

export async function POST(request: Request) {
  if (!isLocalhostRequest(request)) {
    return NextResponse.json(
      { error: "Configuration updates are restricted to localhost." },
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

  const allowedProviders = new Set<TtsProviderPreference>([
    "openai",
    "voicebox",
    "auto",
  ]);
  if (
    typeof body.ttsProvider === "string" &&
    allowedProviders.has(body.ttsProvider as TtsProviderPreference)
  ) {
    updateCeceServerConfig({
      ttsProvider: body.ttsProvider as TtsProviderPreference,
    });
  }

  if (typeof body.voice === "string" && body.voice.trim()) {
    updateCeceServerConfig({ voice: body.voice.trim() });
  }

  if (typeof body.voiceboxUrl === "string" && body.voiceboxUrl.trim()) {
    updateCeceServerConfig({ voiceboxUrl: body.voiceboxUrl.trim() });
  }

  return GET();
}
