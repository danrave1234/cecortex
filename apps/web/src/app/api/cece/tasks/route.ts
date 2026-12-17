import { authorizeCeceRequest, resolveWorkspace } from "../../../../lib/ceceAccess";
import { ownsDesks } from "../../../../lib/ownerDesks";
import { listTasks, changeTask, table } from "../../../../lib/reviewStore";
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
async function handle(req: Request, write: boolean) {
  try {
    const access = await authorizeCeceRequest(req, "tasks");
    if (!access.ok) return access.response;
    const ws = await resolveWorkspace(new URL(req.url).searchParams.get("tenantId"), access);
    if (!ws || !ownsDesks(ws)) return reply({ error: "Owner access with memory management required." }, 403);
    if (write) {
      const text = await req.text();
      if (text.length > 110000) return reply({ error: "Use a smaller snapshot." }, 413);
      if (!(await changeTask(ws.tenantId, JSON.parse(text), Date.now())))
        return reply({ error: "Task not saved. Refresh and check the revision or 100 task limit." }, 409);
      return reply({ ok: true });
    }
    if (new URL(req.url).searchParams.get("availability") === "1") {
      const { error } = await table().select("id", { head: true }).eq("tenant_id", ws.tenantId).limit(1);
      return reply({ available: !error }, error ? 503 : 200);
    }
    return reply({ items: await listTasks(ws.tenantId) });
  } catch {
    return reply({ error: "Tasks unavailable. Check schedule, encrypted storage and migration." }, 503);
  }
}
export const GET = (req: Request) => handle(req, false);
export const POST = (req: Request) => handle(req, true);
