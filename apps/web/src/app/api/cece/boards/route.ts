import { authorizeCeceRequest, resolveWorkspace } from "../../../../lib/ceceAccess";
import { ownsDesks } from "../../../../lib/ownerDesks";
import { boardItems, boardChange } from "../../../../lib/boardStore";
import { CalendarError } from "../../../../lib/boardCalendar";
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
async function handle(req: Request, write: boolean) {
  try {
    const access = await authorizeCeceRequest(req, "memory");
    if (!access.ok) return access.response;
    const ws = await resolveWorkspace(new URL(req.url).searchParams.get("tenantId"), access);
    if (!ws || !ownsDesks(ws)) return reply({ error: "Owner access with memory management required." }, 403);
    const user = access.user.userId;
    if (!write) return reply({ items: await boardItems(ws.tenantId, user) });
    const body = await req.text();
    if (body.length > 8000) return reply({ error: "Request too large." }, 413);
    return reply(await boardChange(ws.tenantId, user, JSON.parse(body)));
  } catch (e) {
    if (!write) return reply({ error: "Boards and calendar are unavailable. Task storage is not ready." }, 503);
    return reply(
      {
        error:
          e instanceof CalendarError
            ? e.message
            : "Cannot complete this change. Check storage, permissions or calendar access and compare again.",
      },
      409,
    );
  }
}
export const GET = (req: Request) => handle(req, false);
export const POST = (req: Request) => handle(req, true);
