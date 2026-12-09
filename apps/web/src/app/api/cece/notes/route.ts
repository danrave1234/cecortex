import { NextResponse } from "next/server";
import { authorizeCeceRequest, resolveWorkspace, unknownWorkspaceResponse } from "../../../../lib/ceceAccess";
import { createNote, deleteNote, listNotes, updateNote } from "../../../../lib/workspaceNotes";

export const runtime = "nodejs";

const NOTE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = (await request.json()) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function failed(error: unknown) {
  if (error instanceof Error && error.message === "notes_full") {
    return NextResponse.json({ error: "notes_full" }, { status: 409 });
  }
  console.error("[notes]", error instanceof Error ? error.message : error);
  return NextResponse.json({ error: "notes_unavailable" }, { status: 500 });
}

export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;
  const workspace = await resolveWorkspace(new URL(request.url).searchParams.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();
  try {
    return NextResponse.json({ notes: await listNotes(workspace.tenantId) });
  } catch (error) {
    return failed(error);
  }
}

/** A note typed by the user. */
export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const workspace = await resolveWorkspace(body.tenantId, access);
  if (!workspace) return unknownWorkspaceResponse();
  try {
    const note = await createNote({
      tenantId: workspace.tenantId,
      userId: access.user.userId,
      title: body.title,
      body: body.body,
      source: "user",
    });
    if (!note) return NextResponse.json({ error: "A note needs a title or some text." }, { status: 400 });
    return NextResponse.json({ note });
  } catch (error) {
    return failed(error);
  }
}

export async function PATCH(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const workspace = await resolveWorkspace(body.tenantId, access);
  if (!workspace) return unknownWorkspaceResponse();
  if (typeof body.id !== "string" || !NOTE_ID.test(body.id)) {
    return NextResponse.json({ error: "Unknown note." }, { status: 404 });
  }
  try {
    const note = await updateNote(workspace.tenantId, body.id, body.title, body.body);
    if (!note) return NextResponse.json({ error: "Unknown note, or it would be empty." }, { status: 404 });
    return NextResponse.json({ note });
  } catch (error) {
    return failed(error);
  }
}

export async function DELETE(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;
  const params = new URL(request.url).searchParams;
  const workspace = await resolveWorkspace(params.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();
  const id = params.get("id") ?? "";
  if (!NOTE_ID.test(id)) return NextResponse.json({ error: "Unknown note." }, { status: 404 });
  try {
    const removed = await deleteNote(workspace.tenantId, id);
    return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Unknown note." }, { status: 404 });
  } catch (error) {
    return failed(error);
  }
}
