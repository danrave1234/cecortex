import { clampText, TURN_LIMITS } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { loadAssistantAllowance, recordUsageAfterResponse, trialEndedResponse } from "../../../../lib/assistantUsage";
import { authorizeCeceRequest, resolveWorkspace } from "../../../../lib/ceceAccess";
import { getCeceServerConfig } from "../../../../lib/ceceServerConfig";
import { isPaidFreshClip, paidVoiceCostMicros, synthesizeCeceSpeech } from "../../../../lib/ceceTtsServer";
import { readWorkspaceSettings, voiceChoice } from "../../../../lib/workspaceSettings";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "speech");
  if (!access.ok) return access.response;

  let body: { text?: unknown; tenantId?: unknown; freeOnly?: unknown };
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

  // The workspace's own voice wins. Without one, the plan's voice (the trial's ElevenLabs) unless
  // the server was told to use one engine for everything. The caller cannot pick a paid voice.
  const chosen = workspace ? voiceChoice(await readWorkspaceSettings(workspace.tenantId)) : null;
  const clip = await synthesizeCeceSpeech(text, {
    ...(chosen ?? {
      provider: getCeceServerConfig().ttsProviderChosen ? undefined : (allowance.preferredVoice ?? undefined),
    }),
    allowPaid: allowance.paidVoice && body.freeOnly !== true,
  });
  if (clip && isPaidFreshClip(clip)) {
    recordUsageAfterResponse(workspace, access.user?.userId ?? null, {
      category: "tts_characters",
      provider: clip.provider,
      quantity: text.length,
      estimatedCostUsdMicros: paidVoiceCostMicros(clip.provider, text.length),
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
