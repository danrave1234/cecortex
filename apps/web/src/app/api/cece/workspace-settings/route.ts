import { isSpeechLanguage } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { isAdminUser } from "../../../../lib/admin/access";
import {
  authorizeCeceRequest,
  canManageAssistant,
  resolveWorkspace,
  unknownWorkspaceResponse,
} from "../../../../lib/ceceAccess";
import {
  CHAT_MODELS,
  cleanProfileText,
  isChatModel,
  isListeningEngine,
  isVoiceId,
  isWorkspaceVoiceEngine,
  readUserRole,
  readWorkspaceSettings,
  saveUserRole,
  saveWorkspaceSettings,
} from "../../../../lib/workspaceSettings";

export const runtime = "nodejs";

/**
 * A workspace's voice, model and profile, and the signed-in user's role, for its members.
 * `canChangeModel` is true for CeCortex admins only.
 */
export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;
  const workspace = await resolveWorkspace(new URL(request.url).searchParams.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();

  const admin = isAdminUser(access.user);
  const [settings, userRole] = await Promise.all([
    readWorkspaceSettings(workspace.tenantId),
    readUserRole(access.user.userId),
  ]);
  return NextResponse.json({
    settings,
    userRole,
    canChangeModel: admin,
    models: admin ? CHAT_MODELS : [],
  });
}

/**
 * Changes a workspace's voice and profile (any member), its chat model (admins only), or the
 * signed-in user's own role.
 * Body: { tenantId, voice?, chatModel?, businessProfile?, assistantPurpose?, userRole? }.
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

  // Anyone may change their own role; the workspace's settings need its owner or an admin.
  const changesWorkspace = [
    "voice",
    "chatModel",
    "businessProfile",
    "assistantPurpose",
    "listeningEngine",
    "creditSaver",
    "speechLanguage",
  ].some(
    (key) => body[key] !== undefined,
  );
  if (changesWorkspace && !canManageAssistant(workspace) && !isAdminUser(access.user)) {
    return NextResponse.json({ error: "Only the workspace's owner or an admin can change these settings." }, { status: 403 });
  }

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
    if (!isAdminUser(access.user)) {
      return NextResponse.json({ error: "Only an admin can change the AI model." }, { status: 403 });
    }
    if (body.chatModel !== null && !isChatModel(body.chatModel)) {
      return NextResponse.json({ error: "Unknown model." }, { status: 400 });
    }
    patch.chatModel = body.chatModel;
  }

  const businessProfile = cleanProfileText(body.businessProfile, "businessProfile");
  if (businessProfile !== null) patch.businessProfile = businessProfile;
  const assistantPurpose = cleanProfileText(body.assistantPurpose, "assistantPurpose");
  if (assistantPurpose !== null) patch.assistantPurpose = assistantPurpose;
  if (body.listeningEngine !== undefined) {
    if (!isListeningEngine(body.listeningEngine)) {
      return NextResponse.json({ error: "Unknown listening engine." }, { status: 400 });
    }
    patch.listeningEngine = body.listeningEngine;
  }
  if (body.speechLanguage !== undefined) {
    if (!isSpeechLanguage(body.speechLanguage)) {
      return NextResponse.json({ error: "Unknown speech language." }, { status: 400 });
    }
    patch.speechLanguage = body.speechLanguage;
  }
  if (body.creditSaver !== undefined) {
    if (typeof body.creditSaver !== "boolean") return NextResponse.json({ error: "Credit saver is on or off." }, { status: 400 });
    patch.creditSaver = body.creditSaver;
  }
  const userRole = typeof body.userRole === "string" ? body.userRole : null;

  if (Object.keys(patch).length === 0 && userRole === null) {
    return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  }

  try {
    if (userRole !== null) await saveUserRole(access.user.userId, userRole);
    const [settings, role] = await Promise.all([
      Object.keys(patch).length > 0
        ? saveWorkspaceSettings(workspace.tenantId, access.user.userId, patch)
        : readWorkspaceSettings(workspace.tenantId),
      readUserRole(access.user.userId),
    ]);
    return NextResponse.json({ settings, userRole: role });
  } catch {
    return NextResponse.json({ error: "Could not save the settings. Try again." }, { status: 500 });
  }
}
