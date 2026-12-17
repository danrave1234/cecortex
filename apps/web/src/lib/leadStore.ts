import { createHmac } from "node:crypto";
import { LEAD_RECORD, SPEND_RECORD, notesClient } from "./workspaceNotes";
import { openSecret, sealSecret } from "./connections/secretBox";
import { campaignKey, type SpendIndex, contactKey, parseLead, type Lead, type SavedLead } from "./leadDesk";

// Keep this separate from note APIs and prompts. Bind the ciphertext to the workspace and row.
export function sealed(tenant: string, id: string, item: Lead) {
  const body = sealSecret(JSON.stringify({ tenant, id, item }));
  if (body.length > 4000) throw Error("Entry too long");
  return body;
}
export function recordId(tenant: string, item: Lead) {
  const key = item.contact ? ["contact", contactKey(item.contact)] : [item.source, item.externalId];
  const h = createHmac("sha256", process.env.INTEGRATIONS_ENCRYPTION_KEY!.trim())
    .update(JSON.stringify(["lead", tenant, ...key]))
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-b${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
function digest(parts: unknown[]) {
  return createHmac("sha256", process.env.INTEGRATIONS_ENCRYPTION_KEY!.trim())
    .update(JSON.stringify(parts))
    .digest("hex");
}
export function spendId(tenant: string, key: string) {
  const h = digest(["spend", tenant, key]);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
export async function spendIndex(tenant: string, items: SavedLead[]) {
  const index: SpendIndex = {};
  const versions = new Map<string, string[]>();
  for (const item of items) {
    if (!item.campaign) continue;
    const key = campaignKey(item);
    index[key] ??= { source: item.source, campaign: item.campaign };
    const members = versions.get(key) ?? [];
    members.push(item.id + ":" + item.version);
    versions.set(key, members);
  }
  for (const [key, members] of versions) index[key]!.basis = digest(["basis", tenant, key, members.sort()]);
  const { data, error } = await notesClient(tenant)
    .from("workspace_notes")
    .select("id,body,updated_at")
    .eq("tenant_id", tenant)
    .eq("title", SPEND_RECORD)
    .limit(501);
  if (error || !data || data.length > 500) throw Error("Spend unavailable");
  for (const row of data) {
    const s = JSON.parse(openSecret(row.body) ?? "null");
    if (!s || s.tenant !== tenant || row.id !== spendId(tenant, campaignKey(s))) throw Error("Invalid spend");
    const entry = (index[campaignKey(s)] ??= { source: s.source, campaign: s.campaign });
    entry.saved = { basis: s.basis, amount: s.amount, currency: s.currency, version: row.updated_at };
  }
  return index;
}
export async function listLeads(tenant: string): Promise<SavedLead[]> {
  const { data, error } = await notesClient(tenant)
    .from("workspace_notes")
    .select("id,body,updated_at")
    .eq("tenant_id", tenant)
    .eq("title", LEAD_RECORD)
    .limit(501);
  if (error || !data) throw Error("Unavailable");
  return data.map((row) => {
    const decoded = JSON.parse(openSecret(row.body) ?? "null");
    const item = parseLead(decoded?.item);
    if (!item || decoded.tenant !== tenant || decoded.id !== row.id) throw Error("Invalid record");
    return { ...item, id: row.id, version: row.updated_at };
  });
}
