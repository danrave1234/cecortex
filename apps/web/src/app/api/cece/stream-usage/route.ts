import { SERVER_LISTENING_USD_MICROS_PER_SECOND } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { recordAssistantUsage } from "../../../../lib/assistantUsage";
import { authorizeCeceRequest, resolveWorkspace, unknownWorkspaceResponse } from "../../../../lib/ceceAccess";
import { STREAM_SESSION_MAX_SECONDS } from "../../../../lib/workspaceSettings";

export const runtime = "nodejs";

/**
 * Records how long one streamed session ran, so streaming counts against the workspace's
 * listening allowance like uploaded clips do. The browser reports it (ElevenLabs bills the
 * account, not the session), so it is capped at what one token allows and rounded up.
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

  const reported = Number(body.seconds);
  if (!Number.isFinite(reported) || reported <= 0) return NextResponse.json({ recorded: 0 });
  const seconds = Math.min(STREAM_SESSION_MAX_SECONDS, Math.ceil(reported));

  await recordAssistantUsage(workspace, access.user.userId, {
    category: "stt_seconds",
    provider: "elevenlabs",
    model: "scribe_v2_realtime",
    quantity: seconds,
    // The same rough per-second estimate as other listening, until ElevenLabs' realtime rate is confirmed.
    estimatedCostUsdMicros: seconds * SERVER_LISTENING_USD_MICROS_PER_SECOND,
    source: "web_voice",
  });
  return NextResponse.json({ recorded: seconds });
}
