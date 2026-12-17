import { NextResponse } from "next/server";
import { authorizeCeceRequest } from "../../../../lib/ceceAccess";
import { getCeceServerConfig, listElevenLabsVoices, probeVoicebox } from "../../../../lib/ceceServerConfig";

export const runtime = "nodejs";

/**
 * The server's default voice and model, and which voice services it can reach. Read-only: the
 * server takes these from its environment, and each workspace picks its own voice and model
 * through /api/cece/workspace-settings. No key, address or other secret is returned.
 */
export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;

  const cfg = getCeceServerConfig();
  const [voicebox, elevenLabsVoices] = await Promise.all([
    probeVoicebox(cfg.voiceboxUrl),
    listElevenLabsVoices(cfg.elevenLabsApiKey),
  ]);

  return NextResponse.json({
    // Preview only. This does not authorize account linking, inference, or a change of payer.
    ...(process.env.CECE_CHATGPT_PLAN_PREVIEW === "true" ? { chatgptPlanPreview: true } : {}),
    hasOpenAiKey: Boolean(cfg.openAiApiKey),
    model: cfg.openAiModel,
    ttsProvider: cfg.ttsProvider,
    voice: cfg.voice,
    elevenlabs: { voices: elevenLabsVoices.slice(0, 24) },
    voicebox: { reachable: voicebox.reachable },
  });
}
