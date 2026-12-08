import { clampText, TURN_LIMITS } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { authorizeCeceRequest, isVoiceName } from "../../../../lib/ceceAccess";
import type { TtsProviderPreference } from "../../../../lib/ceceServerConfig";
import { synthesizeCeceSpeech } from "../../../../lib/ceceTtsServer";

export const runtime = "nodejs";

const PROVIDERS: readonly TtsProviderPreference[] = ["openai", "voicebox", "auto"];

export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "speech");
  if (!access.ok) return access.response;

  let body: { text?: unknown; voice?: unknown; provider?: unknown };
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

  const clip = await synthesizeCeceSpeech(text, {
    voice: isVoiceName(body.voice) ? body.voice.trim() : undefined,
    provider: PROVIDERS.find((p) => p === body.provider),
  });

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
