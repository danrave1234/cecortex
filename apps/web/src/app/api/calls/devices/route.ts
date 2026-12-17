import { PushDeviceInputSchema } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { PHONE_COOKIE, registerDevice, removeDevice } from "../../../../lib/calls/calls";
import { callerInWorkspace, callsFailure } from "../../../../lib/calls/routes";
import { cookieValue, jsonBody } from "../../../../lib/connections/routes";

export const runtime = "nodejs";

/** The app registers the phone it runs on, so Cece can ring it. Sent again whenever the token changes. */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  const who = await callerInWorkspace(request, body?.tenantId);
  if (!who.ok) return who.response;
  const device = PushDeviceInputSchema.safeParse(body?.device);
  if (!device.success) return NextResponse.json({ error: "invalid_device" }, { status: 400 });
  try {
    const userId = who.access.user.userId;
    const id = await registerDevice(userId, who.workspace.tenantId, device.data);
    const previous = cookieValue(request, PHONE_COOKIE);
    if (previous && previous !== id) await removeDevice(userId, { id: previous });
    // Sign-out forms can revoke this installation without carrying the push token.
    const response = NextResponse.json({ ok: true });
    response.cookies.set(PHONE_COOKIE, id, {
      path: "/",
      httpOnly: true,
      secure: request.url.startsWith("https://"),
      sameSite: "strict",
      maxAge: 365 * 24 * 60 * 60,
    });
    return response;
  } catch (error) {
    return callsFailure(error);
  }
}

/** The cookie still identifies this phone if the native push service cannot return a token. */
export async function DELETE(request: Request) {
  const body = await jsonBody(request);
  const who = await callerInWorkspace(request, body?.tenantId);
  if (!who.ok) return who.response;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  const id = cookieValue(request, PHONE_COOKIE);
  if (!id && (token.length < 20 || token.length > 4096)) {
    return NextResponse.json({ error: "invalid_device" }, { status: 400 });
  }
  try {
    await removeDevice(who.access.user.userId, id ? { id } : { token });
    const response = NextResponse.json({ ok: true });
    response.cookies.set(PHONE_COOKIE, "", { path: "/", maxAge: 0 });
    return response;
  } catch (error) {
    return callsFailure(error);
  }
}
