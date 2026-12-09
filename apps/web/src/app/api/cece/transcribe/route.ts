import {
  estimateClipSeconds,
  isUnintelligibleSpeech,
  SERVER_LISTENING_USD_MICROS_PER_SECOND,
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
import { normalizeCeceTranscript } from "../../../../lib/wakeWord";

export const runtime = "nodejs";

// Cece is spoken to in English. Without a fixed language a recogniser guesses from the sound alone,
// and fast or clipped English is sometimes guessed as another language and written in its script.
const SPEECH_LANGUAGE = "en";
// A short hint of words it should expect, so the wake phrase is spelled the way the app matches it.
const SPEECH_HINT = "Hey Cece. Cece, what's waiting? Approve, hold, remember.";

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
  const allowance = await loadAssistantAllowance(workspace, access);
  if (allowance.locked) return trialEndedResponse();
  const secondsLeft = allowance.serverListeningSecondsLeft;
  const paidAllowed = allowance.serverListening && (secondsLeft === null || clipSeconds <= secondsLeft);

  // 1. OpenAI gpt-4o-mini-transcribe (primary fast path when key is connected)
  if (cfg.openAiApiKey && paidAllowed) {
    const attemptOpenAi = async (model: "gpt-4o-mini-transcribe" | "whisper-1") => {
      const oaiForm = new FormData();
      oaiForm.append("file", file, filename);
      oaiForm.append("model", model);
      oaiForm.append("language", SPEECH_LANGUAGE);
      oaiForm.append("prompt", SPEECH_HINT);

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
      vbForm.append("language", SPEECH_LANGUAGE);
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
