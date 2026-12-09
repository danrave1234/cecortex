import { NextResponse } from "next/server";
import { isAdminEmail } from "../../../../lib/admin/access";
import { authorizeCeceRequest, resolveWorkspace, unknownWorkspaceResponse } from "../../../../lib/ceceAccess";
import {
  CHAT_MODELS,
  isChatModel,
  isVoiceId,
  isWorkspaceVoiceEngine,
  readWorkspaceSettings,
  saveWorkspaceSettings,
} from "../../../../lib/workspaceSettings";

export const runtime = "nodejs";

/** A workspace's voice and model, for its members. `canChangeModel` is true for CeCortex admins only. */
export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;
  const workspace = await resolveWorkspace(new URL(request.url).searchParams.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();

  const admin = isAdminEmail(access.user.email);
  return NextResponse.json({
    settings: await readWorkspaceSettings(workspace.tenantId),
    canChangeModel: admin,
    models: admin ? CHAT_MODELS : [],
  });
}

/**
 * Changes a workspace's voice (any member) or chat model (admins only).
 * Body: { tenantId, voice?: { engine, id } | null, chatModel?: string | null }.
 */
export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;

  let body: Record<string, unknown>;
  try {
    body = ((await request.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const workspace = await resolveWorkspace(body.tenantId, access);
  if (!workspace) return unknownWorkspaceResponse();

  const patch: Parameters<typeof saveWorkspaceSettings>[2] = {};

  if (body.voice === null) {
    patch.voice = null;
  } else if (body.voice !== undefined) {
    const voice = body.voice as { engine?: unknown; id?: unknown };
    if (!isWorkspaceVoiceEngine(voice?.engine) || !isVoiceId(voice?.id)) {
      return NextResponse.json({ error: "Unknown voice." }, { status: 400 });
    }
    patch.voice = { engine: voice.engine, id: voice.id };
  }

  if (body.chatModel !== undefined) {
    // The model sets what every reply costs, so only CeCortex admins choose it.
    if (!isAdminEmail(access.user.email)) {
      return NextResponse.json({ error: "Only an admin can change the AI model." }, { status: 403 });
    }
    if (body.chatModel !== null && !isChatModel(body.chatModel)) {
      return NextResponse.json({ error: "Unknown model." }, { status: 400 });
    }
    patch.chatModel = body.chatModel;
  }

  if (patch.voice === undefined && patch.chatModel === undefined) {
    return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  }

  try {
    const settings = await saveWorkspaceSettings(workspace.tenantId, access.user.userId, patch);
    return NextResponse.json({ settings });
  } catch {
    return NextResponse.json({ error: "Could not save the settings. Try again." }, { status: 500 });
  }
}
