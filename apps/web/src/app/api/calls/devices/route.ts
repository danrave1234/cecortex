import { PushDeviceInputSchema } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { registerDevice, removeDevice } from "../../../../lib/calls/calls";
import { callerInWorkspace, callsFailure } from "../../../../lib/calls/routes";
import { jsonBody } from "../../../../lib/connections/routes";

export const runtime = "nodejs";

/** The app registers the phone it runs on, so Cece can ring it. Sent again whenever the token changes. */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  const who = await callerInWorkspace(request, body?.tenantId);
  if (!who.ok) return who.response;
  const device = PushDeviceInputSchema.safeParse(body?.device);
  if (!device.success) return NextResponse.json({ error: "invalid_device" }, { status: 400 });
  try {
    await registerDevice(who.access.user.userId, who.workspace.tenantId, device.data);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return callsFailure(error);
  }
}

/** Stops ringing this phone, for example when the user turns calls off on it or signs out. */
export async function DELETE(request: Request) {
  const body = await jsonBody(request);
  const who = await callerInWorkspace(request, body?.tenantId);
  if (!who.ok) return who.response;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (token.length < 20 || token.length > 4096) return NextResponse.json({ error: "invalid_device" }, { status: 400 });
  try {
    await removeDevice(who.access.user.userId, token);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return callsFailure(error);
  }
}
