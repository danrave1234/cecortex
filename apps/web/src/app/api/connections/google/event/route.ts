import { NextResponse } from "next/server";
import { createCalendarEvent } from "../../../../../lib/connections/google";
import {
  callerAndWorkspace,
  EMAIL_ADDRESS,
  googleFailure,
  isCalendarTime,
  isTimeZone,
  jsonBody,
} from "../../../../../lib/connections/routes";

export const runtime = "nodejs";

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Adds an event Cece proposed, only after the person pressed Add on its card. */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  const who = await callerAndWorkspace(request, body.tenantId);
  if (!who.ok) return who.response;

  const title = text(body.title, 200);
  const { start, end } = body;
  if (!title || !isCalendarTime(start) || !isCalendarTime(end) || Date.parse(end) < Date.parse(start)) {
    return NextResponse.json({ error: "The event needs a title and a start before its end." }, { status: 400 });
  }
  const attendees = Array.isArray(body.attendees)
    ? body.attendees.filter((a): a is string => typeof a === "string" && EMAIL_ADDRESS.test(a)).slice(0, 10)
    : [];
  try {
    const event = await createCalendarEvent(who.access.user.userId, who.workspace.tenantId, {
      title,
      start,
      end,
      timeZone: isTimeZone(body.timeZone) ? body.timeZone : "UTC",
      description: text(body.description, 2000) || undefined,
      location: text(body.location, 200) || undefined,
      attendees,
    });
    return NextResponse.json({ event });
  } catch (error) {
    return googleFailure(error);
  }
}
