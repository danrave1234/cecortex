import { authorizeCeceRequest, resolveWorkspace } from "../../../../lib/ceceAccess";
import { ownsDesks } from "../../../../lib/ownerDesks";
import { campaignKey, report, adScenario, duplicate, parseLead, type Lead } from "../../../../lib/leadDesk";
import { spendId, spendIndex, listLeads, recordId, sealed } from "../../../../lib/leadStore";
import { SPEND_RECORD, LEAD_RECORD, notesClient } from "../../../../lib/workspaceNotes";
import { sealSecret, secretBoxReady } from "../../../../lib/connections/secretBox";
export const runtime = "nodejs";
const reply = (payload: object, status = 200) =>
  Response.json(payload, { status, headers: { "Cache-Control": "private, no-store" } });
const failure = (error: string, status = 400) => reply({ error }, status);
async function handle(req: Request, write: boolean) {
  try {
    const access = await authorizeCeceRequest(req, "memory");
    if (!access.ok) return access.response;
    const ws = await resolveWorkspace(new URL(req.url).searchParams.get("tenantId"), access);
    if (!ws || !ownsDesks(ws)) return failure("Owner access with memory management is required.", 403);
    if (!secretBoxReady()) return failure("Encrypted storage unavailable.", 503);
    const tenant = ws.tenantId;
    if (!write) {
      const items = await listLeads(tenant);
      if (new URL(req.url).searchParams.get("spend") !== "1") return reply({ items });
      try {
        return reply({ items, spend: await spendIndex(tenant, items) });
      } catch {
        return reply({ items, spend: null });
      }
    }
    const text = await req.text();
    if (text.length > 8000) return failure("Batch too large.", 413);
    const data = JSON.parse(text);
    const table = () => notesClient(tenant).from("workspace_notes");
    const conflict = () => failure("The lead changed or already exists. Refresh before retrying.", 409);
    if (data?.spend) {
      const { source, campaign, amount, currency, basis, version, remove } = data.spend;
      if (typeof source !== "string" || typeof campaign !== "string" || !campaign) return failure("Choose a campaign.");
      const key = campaignKey({ source, campaign });
      const id = spendId(tenant, key);
      const items = await listLeads(tenant);
      const index = await spendIndex(tenant, items);
      const entry = index[key];
      const changed = () => failure("Campaign changed. Refresh and check saved spend before retrying.", 409);
      if (!entry || entry.saved?.version !== version) return changed();
      let body = "";
      if (remove !== true) {
        if (!entry.basis || entry.basis !== basis) return changed();
        const row = report(items).find((r) => campaignKey(r) === key);
        if (!row || !currency || adScenario(row, amount)?.currency !== currency)
          return failure("Check currency, sales, costs and spend.");
        body = sealSecret(JSON.stringify({ tenant, source, campaign, basis, amount, currency }));
      }
      if (!entry.saved) {
        if (remove === true) return changed();
        if (Object.values(index).filter((e) => e.saved).length >= 500)
          return failure("Remove an old spend entry first.");
        const result = await table().insert([
          { id, tenant_id: tenant, created_by: access.user.userId, source: "user", title: SPEND_RECORD, body },
        ]);
        if (result.error?.code === "23505") return changed();
        if (result.error) throw Error();
      } else {
        const op = remove === true ? table().delete() : table().update({ body });
        const result = await op
          .eq("tenant_id", tenant)
          .eq("title", SPEND_RECORD)
          .eq("id", id)
          .eq("updated_at", version)
          .select("id")
          .maybeSingle();
        if (result.error) throw Error();
        if (!result.data) return changed();
      }
      return reply({ ok: true });
    }
    if (data?.id) {
      const { id, version } = data;
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id) || typeof version !== "string" || !version)
        return failure("Invalid revision.");
      const item = parseLead(data.item);
      if (data.remove !== true) {
        if (!item) return failure("Check the contact, stage and follow-up date.");
        const saved = await listLeads(tenant);
        if (saved.some((x) => x.id !== id && duplicate(x, item))) return conflict();
        const old = saved.find((x) => x.id === id);
        if (!old || old.version !== version) return conflict();
        if (
          old.stage === "Do not contact" &&
          (item.stage !== old.stage ||
            item.contact !== old.contact ||
            item.source !== old.source ||
            item.externalId !== old.externalId)
        )
          return failure("This contact has opted out.");
      }
      const query = data.remove === true ? table().delete() : table().update({ body: sealed(tenant, id, item!) });
      const result = await query
        .eq("tenant_id", tenant)
        .eq("title", LEAD_RECORD)
        .eq("id", id)
        .eq("updated_at", version)
        .select("id")
        .maybeSingle();
      if (result.error) throw Error();
      return result.data ? reply({ ok: true }) : conflict();
    }
    if (!Array.isArray(data?.items) || !data.items.length || data.items.length > 20) return failure("Invalid batch.");
    const existing = await listLeads(tenant);
    const added: Lead[] = [];
    for (const value of data.items) {
      const item = parseLead(value);
      if (!item) return failure("Invalid lead. Check the required fields.");
      if (!existing.some((x) => duplicate(x, item)) && !added.some((x) => duplicate(x, item))) added.push(item);
    }
    if (existing.length + added.length > 500) return failure("This workspace can hold 500 leads.");
    if (added.length) {
      const result = await table().insert(
        added.map((item) => {
          const id = recordId(tenant, item);
          return {
            id,
            tenant_id: tenant,
            created_by: access.user.userId,
            source: "user",
            title: LEAD_RECORD,
            body: sealed(tenant, id, item),
          };
        }),
      );
      if (result.error?.code === "23505") return conflict();
      if (result.error) throw Error();
    }
    return reply({ added: added.length, skipped: data.items.length - added.length });
  } catch {
    return failure("Could not confirm the lead data. Refresh before retrying.", 503);
  }
}
export const GET = (req: Request) => handle(req, false);
export const POST = (req: Request) => handle(req, true);
