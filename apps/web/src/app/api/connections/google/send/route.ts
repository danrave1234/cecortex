import { NextResponse } from "next/server";
import { AUTO_SEND_DAILY_LIMIT } from "../../../../../lib/autoActions";
import { sendGmail, SendLimitReached } from "../../../../../lib/connections/google";
import { callerAndWorkspace, EMAIL_ADDRESS, googleFailure, jsonBody } from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

/**
 * Sends an email from the person's Gmail: when they press Send on its card, or when its
 * countdown ends because they let Cece send without asking and did not press Undo.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const who = await callerAndWorkspace(request, body.tenantId);
  if (!who.ok) return who.response;

  const to = typeof body.to === "string" ? body.to.trim() : "";
  const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, 200) : "";
  const text = typeof body.body === "string" ? body.body.slice(0, 8000) : "";
  if (!EMAIL_ADDRESS.test(to)) return NextResponse.json({ error: "The email needs one valid address to send to." }, { status: 400 });
  if (!text.trim()) return NextResponse.json({ error: "The email is empty." }, { status: 400 });
  try {
    const sent = await sendGmail(who.access.user.userId, who.workspace.tenantId, { to, subject, body: text }, AUTO_SEND_DAILY_LIMIT);
    return NextResponse.json({ sent });
  } catch (error) {
    if (error instanceof SendLimitReached) {
      return NextResponse.json({ error: "send_limit", limit: AUTO_SEND_DAILY_LIMIT }, { status: 429 });
    }
    return googleFailure(error);
  }
}
