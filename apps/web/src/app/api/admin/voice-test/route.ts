import { clampText } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { getAdmin } from "../../../../lib/admin/access";
import { synthesizeForLab, type LabProvider } from "../../../../lib/ceceTtsServer";

export const runtime = "nodejs";

const PROVIDERS: readonly LabProvider[] = ["openai", "elevenlabs", "edge", "voicebox"];

/** Speaks one line with one engine and voice for the admin voice lab, and reports how long it took. */
export async function POST(request: Request) {
  // Admin only, and a plain 404 for anyone else so the route is not advertised.
  if (!(await getAdmin())) return NextResponse.json({ error: "Not found." }, { status: 404 });

  let body: { provider?: unknown; voice?: unknown; text?: unknown };
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const provider = PROVIDERS.find((p) => p === body.provider);
  const voice = clampText(body.voice, 80);
  const text = clampText(body.text, 300);
  if (!provider || !voice || !text) return NextResponse.json({ error: "Choose an engine, a voice and a line." }, { status: 400 });

  return NextResponse.json(await synthesizeForLab(provider, text, voice));
}
