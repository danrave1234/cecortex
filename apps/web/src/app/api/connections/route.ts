import { NextResponse } from "next/server";
import { facebookMessengerSetupMissing, facebookSetupMissing, facebookStatus } from "../../../lib/connections/facebook";
import { googleSetupMissing, googleStatus } from "../../../lib/connections/google";
import { callerAndWorkspace } from "../../../lib/connections/routes";

export const runtime = "nodejs";

/** The caller's connections in a workspace, and what the server still needs for each. */
export async function GET(request: Request) {
  const who = await callerAndWorkspace(request, new URL(request.url).searchParams.get("tenantId"));
  if (!who.ok) return who.response;
  const googleMissing = googleSetupMissing();
  const facebookMissing = facebookSetupMissing();
  const { userId } = who.access.user;
  const { tenantId } = who.workspace;
  try {
    const [google, facebook] = await Promise.all([
      googleMissing.length === 0 ? googleStatus(userId, tenantId) : null,
      facebookMissing.length === 0 ? facebookStatus(userId, tenantId) : null,
    ]);
    return NextResponse.json({
      google: { available: googleMissing.length === 0, missing: googleMissing, status: google },
      facebook: {
        available: facebookMissing.length === 0, missing: facebookMissing, status: facebook,
        messengerEnabled: facebookMessengerSetupMissing().length === 0,
      },
    });
  } catch (error) {
    console.error("[connections]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "connections_unavailable" }, { status: 500 });
  }
}
