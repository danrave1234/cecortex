import {
  estimateClipSeconds,
  isUnintelligibleSpeech,
  SERVER_LISTENING_USD_MICROS_PER_SECOND,
} from "@cecortex/domain";
import { NextResponse } from "next/server";
import { loadAssistantAllowance, recordAssistantUsage, trialEndedResponse } from "../../../../lib/assistantUsage";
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

function transcriptionResponse(
  rawText: string,
  provider: string,
  stats?: { peak: number; rms: number },
) {
  const normalized = normalizeCeceTranscript(rawText);
  // Text in another script means the recogniser mis-heard English; it is dropped, not passed on.
  const filtered = isWhisperSilenceHallucination(normalized) || isUnintelligibleSpeech(normalized);
  // What was said is never logged: a server log outlives the conversation and is read by other people.
  console.log("[cece-stt]", {
    peak: Number((stats?.peak ?? 0).toFixed(3)),
    rms: Number((stats?.rms ?? 0).toFixed(4)),
    heardChars: rawText.length,
    filtered,
  });
  return NextResponse.json(
    filtered
      ? { text: "", provider: "silence-filtered" }
      : { text: normalized, provider },
  );
}

/** About three minutes of 16 kHz mono speech; a listen is capped at 45 seconds, so anything larger is not ours. */
const MAX_CLIP_BYTES = 6_000_000;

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
  let wavStats: { peak: number; rms: number } | undefined;
  let clipSeconds = 0;
  if (file instanceof Blob) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { isWav, peak, rms, durationSec } = analyzeWav16Pcm(bytes);
    wavStats = { peak, rms };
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

  // Paid transcription is charged to the workspace the clip is for. Without one, or past its
  // allowance for the day, only the free local engine below may be used.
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
      if (!res.ok) return null;
      const data = (await res.json()) as { text?: string };
      return transcriptionResponse(data.text ?? "", `openai-${model}`, wavStats);
    };

    const result =
      (await attemptOpenAi("gpt-4o-mini-transcribe").catch(() => null)) ??
      (await attemptOpenAi("whisper-1").catch(() => null));
    if (result) {
      void recordAssistantUsage(workspace, access.user?.userId ?? null, {
        category: "stt_seconds",
        provider: "openai",
        model: "gpt-4o-mini-transcribe",
        quantity: clipSeconds,
        estimatedCostUsdMicros: clipSeconds * SERVER_LISTENING_USD_MICROS_PER_SECOND,
        source: "web_listening",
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
        return transcriptionResponse(
          data.text ?? data.transcript ?? "",
          "voicebox-whisper",
          wavStats,
        );
      }
    } catch {
      // ignore
    }
  }

  if (cfg.openAiApiKey && !paidAllowed) {
    return NextResponse.json(
      {
        error: "listening_limit",
        message:
          "Today's server listening is used up for this workspace. Type to Cece, or use a browser that listens on the device.",
      },
      { status: 429 },
    );
  }

  return NextResponse.json(
    {
      error: "needs_stt_provider",
      message:
        "Connect your OpenAI key (or start Voicebox / open localhost:3033 in Chrome) for live microphone transcription.",
    },
    { status: 422 },
  );
}
