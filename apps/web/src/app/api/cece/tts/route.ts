import { clampText, PAID_VOICE_USD_MICROS_PER_CHARACTER, TURN_LIMITS } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { loadAssistantAllowance, recordAssistantUsage, trialEndedResponse } from "../../../../lib/assistantUsage";
import { authorizeCeceRequest, isVoiceName, resolveWorkspace } from "../../../../lib/ceceAccess";
import type { TtsProviderPreference } from "../../../../lib/ceceServerConfig";
import { isPaidFreshClip, synthesizeCeceSpeech } from "../../../../lib/ceceTtsServer";

export const runtime = "nodejs";

const PROVIDERS: readonly TtsProviderPreference[] = ["openai", "voicebox", "auto"];

export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "speech");
  if (!access.ok) return access.response;

  let body: { text?: unknown; voice?: unknown; provider?: unknown; tenantId?: unknown };
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // Speech is billed by the character, so the text is cut to one reply's length before it is voiced.
  const text = clampText(body.text, TURN_LIMITS.speechChars);
  if (!text) {
    return NextResponse.json({ error: "Missing text." }, { status: 400 });
  }

  // Without a workspace there is nothing to charge a paid voice to, so the free voice is used.
  const workspace = body.tenantId === undefined ? null : await resolveWorkspace(body.tenantId, access);
  const allowance = await loadAssistantAllowance(workspace, access);
  if (allowance.locked) return trialEndedResponse();

  const clip = await synthesizeCeceSpeech(text, {
    voice: isVoiceName(body.voice) ? body.voice.trim() : undefined,
    provider: PROVIDERS.find((p) => p === body.provider),
    allowPaid: allowance.paidVoice,
  });
  if (clip && isPaidFreshClip(clip)) {
    void recordAssistantUsage(workspace, access.user?.userId ?? null, {
      category: "tts_characters",
      provider: clip.provider,
      quantity: text.length,
      estimatedCostUsdMicros: text.length * PAID_VOICE_USD_MICROS_PER_CHARACTER,
      source: "web_voice",
    });
  }

  if (!clip) {
    return NextResponse.json(
      { error: "No neural voice engine was able to synthesize audio." },
      { status: 502 },
    );
  }

  return new NextResponse(Buffer.from(clip.buffer), {
    status: 200,
    headers: {
      "Content-Type": clip.contentType,
      "Cache-Control": "no-store",
      "X-Cece-Voice-Provider": clip.provider,
      "X-Cece-Cache": clip.cacheHit ? "hit" : "miss",
    },
  });
}
