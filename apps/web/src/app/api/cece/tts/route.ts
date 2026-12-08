import { NextResponse } from "next/server";
import type { TtsProviderPreference } from "../../../../lib/ceceServerConfig";
import { synthesizeCeceSpeech } from "../../../../lib/ceceTtsServer";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let body: { text?: string; voice?: string; provider?: TtsProviderPreference };
  try {
    body = (await request.json()) as {
      text?: string;
      voice?: string;
      provider?: TtsProviderPreference;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const text = (body.text ?? "").trim();
  if (!text) {
    return NextResponse.json({ error: "Missing text." }, { status: 400 });
  }

  const clip = await synthesizeCeceSpeech(text, {
    voice: body.voice,
    provider: body.provider,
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
