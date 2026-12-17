import { clampText, prepareFactForStorage, TURN_LIMITS } from "@cecortex/domain";
import { NextResponse } from "next/server";
import {
  authorizeCeceRequest,
  type CeceWorkspaceIdentity,
  resolveWorkspace,
  unknownWorkspaceResponse,
} from "../../../../lib/ceceAccess";
import {
  forgetClientFact,
  clientMemoryPage,
  rememberClientFact,
} from "../../../../lib/ceceClientMemory";

export const runtime = "nodejs";

const denied = () => NextResponse.json({ error: "You don’t have permission to do that in client memory." }, { status: 403 });

async function page(workspace: CeceWorkspaceIdentity, offset = 0, subject = "") {
  if (workspace.memoryAccess !== "manage" && workspace.memoryAccess !== "read") return denied();
  const result = await clientMemoryPage(workspace.tenantId, offset, subject);
  return NextResponse.json({ ...result, canManage: workspace.memoryAccess === "manage" }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;

  const workspace = await resolveWorkspace(new URL(request.url).searchParams.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();

  return page(workspace);
}

export async function POST(request: Request) {
  const access = await authorizeCeceRequest(request, "memory");
  if (!access.ok) return access.response;

  let body: Record<string, unknown>;
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const workspace = await resolveWorkspace(body.tenantId, access);
  if (!workspace) return unknownWorkspaceResponse();

  // Keep client names out of URLs and access logs.
  if (body.action === "search") {
    const offset = body.offset ?? 0;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 2_147_483_647) {
      return NextResponse.json({ error: "Invalid page offset." }, { status: 400 });
    }
    return page(workspace, offset, clampText(body.subject, TURN_LIMITS.nameChars));
  }
  if (body.action !== undefined) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  if (workspace.memoryAccess !== "manage") return denied();
  const fact = clampText(body.fact, TURN_LIMITS.factChars);
  if (!prepareFactForStorage({ fact })) {
    return NextResponse.json(
      { error: "Add a detail without sensitive information." },
      { status: 400 },
    );
  }

  const saved = await rememberClientFact({
    tenantId: workspace.tenantId,
    clientName: clampText(body.clientName, TURN_LIMITS.nameChars),
    fact,
    category: typeof body.category === "string" ? body.category : null,
  });
  return NextResponse.json({ fact: saved });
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
  if (workspace.memoryAccess !== "manage") return denied();
  if (!id) {
    return NextResponse.json(
      { error: "Missing memory id to remove." },
      { status: 400 },
    );
  }

  // The id is looked up inside this workspace's facts only, so another workspace's id removes nothing.
  const removed = await forgetClientFact({ tenantId: workspace.tenantId, id });
  return NextResponse.json({ removed });
}
