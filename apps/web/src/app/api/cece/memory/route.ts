import { clampText, redactSensitive, TURN_LIMITS } from "@cecortex/domain";
import { NextResponse } from "next/server";
import {
  authorizeCeceRequest,
  resolveWorkspace,
  unknownWorkspaceResponse,
} from "../../../../lib/ceceAccess";
import {
  forgetClientFact,
  listClientMemories,
  rememberClientFact,
} from "../../../../lib/ceceClientMemory";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;

  const workspace = await resolveWorkspace(new URL(request.url).searchParams.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();

  const facts = await listClientMemories(workspace.tenantId);
  return NextResponse.json({ facts });
}

export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;

  let body: { tenantId?: unknown; clientName?: unknown; fact?: unknown; category?: unknown };
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const workspace = await resolveWorkspace(body.tenantId, access);
  if (!workspace) return unknownWorkspaceResponse();

  // A note typed by hand gets the same censoring as one heard by voice, so no card number or password is stored.
  const fact = redactSensitive(clampText(body.fact, TURN_LIMITS.factChars)).redacted;
  if (!fact) {
    return NextResponse.json(
      { error: "Memory detail cannot be empty." },
      { status: 400 },
    );
  }

  const saved = await rememberClientFact({
    tenantId: workspace.tenantId,
    clientName: clampText(body.clientName, TURN_LIMITS.nameChars),
    fact,
    category: typeof body.category === "string" ? body.category : null,
  });
  const facts = await listClientMemories(workspace.tenantId);
  return NextResponse.json({ fact: saved, facts });
}

export async function DELETE(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;

  const { searchParams } = new URL(request.url);
  let tenantId: unknown = searchParams.get("tenantId");
  let id = clampText(searchParams.get("id"), 80);

  if (!tenantId || !id) {
    try {
      const body = ((await request.json()) ?? {}) as { tenantId?: unknown; id?: unknown };
      tenantId = tenantId || body.tenantId;
      id = id || clampText(body.id, 80);
    } catch {
      // The id and tenant may be given in the query alone; a missing body is not an error.
    }
  }

  const workspace = await resolveWorkspace(tenantId, access);
  if (!workspace) return unknownWorkspaceResponse();
  if (!id) {
    return NextResponse.json(
      { error: "Missing memory id to remove." },
      { status: 400 },
    );
  }

  // The id is looked up inside this workspace's facts only, so another workspace's id removes nothing.
  const removed = await forgetClientFact({ tenantId: workspace.tenantId, id });
  const facts = await listClientMemories(workspace.tenantId);
  return NextResponse.json({ removed, facts });
}
