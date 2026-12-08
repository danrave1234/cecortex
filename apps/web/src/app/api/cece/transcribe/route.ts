import { isUnintelligibleSpeech } from "@cecortex/domain";
import { NextResponse } from "next/server";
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
  console.log("[cece-stt]", {
    peak: Number((stats?.peak ?? 0).toFixed(3)),
    rms: Number((stats?.rms ?? 0).toFixed(4)),
    raw: rawText,
    out: filtered ? "" : normalized,
  });
  return NextResponse.json(
    filtered
      ? { text: "", provider: "silence-filtered" }
      : { text: normalized, provider },
  );
}

export async function POST(request: Request) {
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
  let wavStats: { peak: number; rms: number } | undefined;
  if (file instanceof Blob) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { isWav, peak, rms } = analyzeWav16Pcm(bytes);
    wavStats = { peak, rms };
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

  // 1. OpenAI gpt-4o-mini-transcribe (primary fast path when key is connected)
  if (cfg.openAiApiKey) {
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
      return result;
    }
  }

  // 2. Voicebox Local Whisper Turbo fallback (http://127.0.0.1:17493/transcribe)
  const vb = await probeVoicebox(cfg.voiceboxUrl);
  if (vb.reachable) {
    try {
      const vbForm = new FormData();
      vbForm.append("file", file, filename);
      vbForm.append("model", "turbo");
      vbForm.append("language", SPEECH_LANGUAGE);
      const res = await fetch(`${cfg.voiceboxUrl}/transcribe`, {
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

  return NextResponse.json(
    {
      error: "needs_stt_provider",
      message:
        "Connect your OpenAI key (or start Voicebox / open localhost:3033 in Chrome) for live microphone transcription.",
    },
    { status: 422 },
  );
}
