import { NextResponse } from "next/server";
import { createGmailDraft } from "../../../../../lib/connections/google";
import { callerAndWorkspace, EMAIL_ADDRESS, googleFailure, jsonBody } from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

/** Saves an email Cece drafted to the person's Gmail drafts, when they press the button. Nothing is sent. */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const who = await callerAndWorkspace(request, body.tenantId);
  if (!who.ok) return who.response;

  const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, 200) : "";
  const text = typeof body.body === "string" ? body.body.slice(0, 8000) : "";
  const to = typeof body.to === "string" && EMAIL_ADDRESS.test(body.to.trim()) ? body.to.trim() : undefined;
  if (!text.trim()) return NextResponse.json({ error: "The draft is empty." }, { status: 400 });
  try {
    const draft = await createGmailDraft(who.access.user.userId, who.workspace.tenantId, { to, subject, body: text });
    return NextResponse.json({ draft });
  } catch (error) {
    return googleFailure(error);
  }
}
