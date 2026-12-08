import { NextResponse } from "next/server";
import {
  forgetClientFact,
  listClientMemories,
  rememberClientFact,
  type ClientMemoryCategory,
} from "../../../../lib/ceceClientMemory";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tenantId = (searchParams.get("tenantId") ?? "default").trim() || "default";
  const facts = await listClientMemories(tenantId);
  return NextResponse.json({ facts });
}

export async function POST(request: Request) {
  let body: {
    tenantId?: string;
    clientName?: string;
    fact?: string;
    category?: ClientMemoryCategory;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const tenantId = (body.tenantId ?? "default").trim() || "default";
  const fact = (body.fact ?? "").trim();
  if (!fact) {
    return NextResponse.json(
      { error: "Memory detail cannot be empty." },
      { status: 400 },
    );
  }

  const saved = await rememberClientFact({
    tenantId,
    clientName: body.clientName,
    fact,
    category: body.category,
  });
  const facts = await listClientMemories(tenantId);
  return NextResponse.json({ fact: saved, facts });
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  let tenantId = (searchParams.get("tenantId") ?? "").trim();
  let id = (searchParams.get("id") ?? "").trim();

  if (!tenantId || !id) {
    try {
      const body = (await request.json()) as { tenantId?: string; id?: string };
      tenantId = tenantId || (body.tenantId ?? "").trim();
      id = id || (body.id ?? "").trim();
    } catch {
      // No JSON body provided
    }
  }

  tenantId = tenantId || "default";
  if (!id) {
    return NextResponse.json(
      { error: "Missing memory id to remove." },
      { status: 400 },
    );
  }

  const removed = await forgetClientFact({ tenantId, id });
  const facts = await listClientMemories(tenantId);
  return NextResponse.json({ removed, facts });
}
