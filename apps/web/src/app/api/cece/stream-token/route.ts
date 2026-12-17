import { NextResponse } from "next/server";
import { speechLanguageProfile, STREAMING_LISTENING_USD_MICROS_PER_SECOND } from "@cecortex/domain";
import { loadAssistantAllowance, recordAssistantUsage, trialEndedResponse } from "../../../../lib/assistantUsage";
import { authorizeCeceRequest, resolveWorkspace, unknownWorkspaceResponse } from "../../../../lib/ceceAccess";
import { getCeceServerConfig } from "../../../../lib/ceceServerConfig";
import {
  readWorkspaceSettings,
  STREAM_PREPAID_SECONDS,
  STREAM_SESSION_MAX_SECONDS,
} from "../../../../lib/workspaceSettings";

export const runtime = "nodejs";

/**
 * A single-use ElevenLabs token for streaming one utterance to its realtime transcription,
 * straight from the browser. The ElevenLabs key never leaves the server. Only a workspace that
 * chose streaming, and that still has listening time, gets one; the app uploads clips otherwise.
 */
export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "listen");
  if (!access.ok) return access.response;

  let body: Record<string, unknown>;
  try {
    body = ((await request.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const workspace = await resolveWorkspace(body.tenantId, access);
  if (!workspace) return unknownWorkspaceResponse();

  const [allowance, settings] = await Promise.all([
    loadAssistantAllowance(workspace, access),
    readWorkspaceSettings(workspace.tenantId),
  ]);
  if (allowance.locked) return trialEndedResponse();
  if (settings.listeningEngine !== "streaming") {
    return NextResponse.json({ error: "streaming_off" }, { status: 409 });
  }
  const secondsLeft = allowance.serverListeningSecondsLeft;
  if (!allowance.serverListening || (secondsLeft !== null && secondsLeft < STREAM_PREPAID_SECONDS)) {
    return NextResponse.json({ error: "listening_limit" }, { status: 429 });
  }

  const apiKey = getCeceServerConfig().elevenLabsApiKey;
  if (!apiKey) return NextResponse.json({ error: "streaming_unavailable" }, { status: 503 });

  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/single-use-token/realtime_scribe?max_session_duration_seconds=${STREAM_SESSION_MAX_SECONDS}`,
      { method: "POST", headers: { "xi-api-key": apiKey }, signal: AbortSignal.timeout(5000), cache: "no-store" },
    );
    if (!res.ok) {
      console.error("[elevenlabs] realtime token refused", { status: res.status });
      return NextResponse.json({ error: "streaming_unavailable" }, { status: 503 });
    }
    const data = (await res.json()) as { token?: unknown };
    if (typeof data.token !== "string" || !data.token) {
      return NextResponse.json({ error: "streaming_unavailable" }, { status: 503 });
    }
    // Charged before the token leaves the server; /api/cece/stream-usage adds any time beyond it.
    await recordAssistantUsage(workspace, access.user.userId, {
      category: "stt_seconds",
      provider: "elevenlabs",
      model: "scribe_v2_realtime",
      quantity: STREAM_PREPAID_SECONDS,
      estimatedCostUsdMicros: STREAM_PREPAID_SECONDS * STREAMING_LISTENING_USD_MICROS_PER_SECOND,
      source: "web_voice",
    });
    return NextResponse.json(
      {
        token: data.token,
        maxSeconds: STREAM_SESSION_MAX_SECONDS,
        // The workspace's language, so the browser cannot pick a different one from the setting.
        languageCode: speechLanguageProfile(settings.speechLanguage).elevenLabsLanguage,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    console.error("[elevenlabs] realtime token failed");
    return NextResponse.json({ error: "streaming_unavailable" }, { status: 503 });
  }
}
