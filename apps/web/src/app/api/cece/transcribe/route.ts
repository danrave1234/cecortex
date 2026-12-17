import {
  estimateClipSeconds,
  isUnintelligibleSpeech,
  SERVER_LISTENING_USD_MICROS_PER_SECOND,
  speechLanguageProfile,
} from "@cecortex/domain";
import { NextResponse } from "next/server";
import { loadAssistantAllowance, recordUsageAfterResponse, trialEndedResponse } from "../../../../lib/assistantUsage";
import { authorizeCeceRequest, resolveWorkspace } from "../../../../lib/ceceAccess";
import {
  getCeceServerConfig,
  probeVoicebox,
} from "../../../../lib/ceceServerConfig";
import {
  analyzeWav16Pcm,
  isWhisperSilenceHallucination,
} from "../../../../lib/speechSilenceGuard";
import { readWorkspaceSettings } from "../../../../lib/workspaceSettings";
import { normalizeCeceTranscript } from "../../../../lib/wakeWord";

export const runtime = "nodejs";

function transcriptionResponse(rawText: string, provider: string) {
  const normalized = normalizeCeceTranscript(rawText);
  // Text in another script means the recogniser mis-heard English; it is dropped, not passed on.
  const filtered = isWhisperSilenceHallucination(normalized) || isUnintelligibleSpeech(normalized);
  return NextResponse.json(
    filtered
      ? { text: "", provider: "silence-filtered" }
      : { text: normalized, provider },
  );
}

/** About three minutes of 16 kHz mono speech; a listen is capped at 45 seconds, so anything larger is not ours. */
const MAX_CLIP_BYTES = 4_000_000;

export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "listen");
  if (!access.ok) return access.response;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data with audio file." },
      { status: 400 },
    );
  }

  const file = formData.get("file");
  if (file instanceof Blob && file.size > MAX_CLIP_BYTES) {
    return NextResponse.json({ error: "Audio clip is too large." }, { status: 413 });
  }
  let clipSeconds = 0;
  if (file instanceof Blob) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { isWav, peak, rms, durationSec } = analyzeWav16Pcm(bytes);
    clipSeconds = isWav ? Math.max(1, Math.ceil(durationSec)) : estimateClipSeconds(file.size, null);
    if (isWav && (peak < 0.012 || rms < 0.0025)) {
      return NextResponse.json({ text: "", provider: "vad-silence-gate" });
    }
  }

  if (!(file instanceof Blob) || file.size < 200) {
    return NextResponse.json(
      { error: "Audio clip was empty or too short." },
      { status: 400 },
    );
  }

  const filename = file.type.includes("wav") ? "speech.wav" : "speech.webm";
  const cfg = getCeceServerConfig();

  // Paid transcription is charged to the workspace the clip is for. Without one, out of credits or
  // with Credit saver on, only the free local engine below may be used.
  const requestedWorkspace = formData.get("tenantId");
  const workspace = typeof requestedWorkspace === "string" ? await resolveWorkspace(requestedWorkspace, access) : null;
  // The workspace's language decides what the transcriber is told; English without one.
  const [allowance, settings] = await Promise.all([
    loadAssistantAllowance(workspace, access),
    workspace ? readWorkspaceSettings(workspace.tenantId) : null,
  ]);
  if (allowance.locked) return trialEndedResponse();
  const speech = speechLanguageProfile(settings?.speechLanguage);
  const secondsLeft = allowance.serverListeningSecondsLeft;
  const paidAllowed = allowance.serverListening && (secondsLeft === null || clipSeconds <= secondsLeft);

  // 1. OpenAI gpt-4o-mini-transcribe (primary fast path when key is connected)
  if (cfg.openAiApiKey && paidAllowed) {
    const attemptOpenAi = async (model: "gpt-4o-mini-transcribe" | "whisper-1") => {
      const oaiForm = new FormData();
      oaiForm.append("file", file, filename);
      oaiForm.append("model", model);
      if (speech.transcriptionLanguage) oaiForm.append("language", speech.transcriptionLanguage);
      // Words to expect, so the wake phrase is spelled the way the app matches it.
      oaiForm.append("prompt", speech.transcriptionPrompt);

      const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.openAiApiKey}` },
        body: oaiForm,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        console.error("[transcribe] OpenAI refused", { model, status: res.status });
        return null;
      }
      const data = (await res.json()) as { text?: string };
      return transcriptionResponse(data.text ?? "", `openai-${model}`);
    };

    let usedModel: "gpt-4o-mini-transcribe" | "whisper-1" = "gpt-4o-mini-transcribe";
    let result = await attemptOpenAi("gpt-4o-mini-transcribe").catch(() => null);
    if (!result) {
      usedModel = "whisper-1";
      result = await attemptOpenAi("whisper-1").catch(() => null);
    }
    if (result) {
      recordUsageAfterResponse(workspace, access.user?.userId ?? null, {
        category: "stt_seconds",
        provider: "openai",
        model: usedModel,
        quantity: clipSeconds,
        // whisper-1 costs about $0.006 a minute, twice the mini model, so it is charged as itself.
        estimatedCostUsdMicros: clipSeconds * SERVER_LISTENING_USD_MICROS_PER_SECOND * (usedModel === "whisper-1" ? 2 : 1),
        // "Hey Cece" checks are listening too, labelled so a customer can see what used credits.
        source: formData.get("purpose") === "wake" ? "web_wake" : "web_listening",
      });
      return result;
    }
  }

  // 2. Voicebox's local Whisper, through its OpenAI-style route. Free, so no allowance applies.
  const vb = await probeVoicebox(cfg.voiceboxUrl);
  if (vb.reachable) {
    try {
      const vbForm = new FormData();
      vbForm.append("file", file, filename);
      vbForm.append("model", "whisper-1");
      if (speech.transcriptionLanguage) vbForm.append("language", speech.transcriptionLanguage);
      const res = await fetch(`${cfg.voiceboxUrl}/v1/audio/transcriptions`, {
        method: "POST",
        body: vbForm,
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const data = (await res.json()) as { text?: string; transcript?: string };
        return transcriptionResponse(data.text ?? data.transcript ?? "", "voicebox-whisper");
      }
    } catch (error) {
      console.error("[transcribe] Voicebox failed", error instanceof Error ? error.name : error);
    }
  }

  if (cfg.openAiApiKey && !paidAllowed) {
    return NextResponse.json(
      {
        error: "listening_limit",
        message:
          "Paid listening is off for this workspace (Credit saver is on, or credits ran out). Cece listens through your browser instead; you can also type.",
      },
      { status: 429 },
    );
  }

  return NextResponse.json(
    {
      error: "needs_stt_provider",
      message:
        "Voice transcription is not available right now. Type to Cece, or try again in a moment.",
    },
    { status: 422 },
  );
}
