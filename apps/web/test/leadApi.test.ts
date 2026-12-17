import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "../src/app/api/cece/leads/route";
import { listNotes, updateNote, deleteNote } from "../src/lib/workspaceNotes";
const tenantId = "11111111-1111-4111-8111-111111111111";
let role = "owner";
vi.mock("../src/lib/ceceAccess", () => ({
  authorizeCeceRequest: async () => ({ ok: true, user: { userId: "owner" } }),
  resolveWorkspace: async () => ({ tenantId, role, memoryAccess: "manage" }),
}));
const rows: any[] = [];
const from = vi.fn(() => {
  const filters: ((r: any) => boolean)[] = [];
  let update: any,
    del = false;
  const matches = () => rows.filter((row) => filters.every((f) => f(row)));
  const query = {
    select() {
      return this;
    },
    eq(k: string, v: string) {
      filters.push((r) => r[k] === v);
      return this;
    },
    neq(k: string, v: string) {
      filters.push((r) => r[k] !== v);
      return this;
    },
    order() {
      return this;
    },
    limit: () => ({ data: matches() }),
    insert(records: any[]) {
      for (const r of records) rows.push({ ...r, updated_at: "v1" });
      return { error: null };
    },
    update(data: any) {
      update = data;
      return this;
    },
    delete() {
      del = true;
      return this;
    },
    maybeSingle() {
      const row = matches()[0];
      if (row && update) Object.assign(row, update, { updated_at: "v2" });
      if (row && del) rows.splice(rows.indexOf(row), 1);
      return { data: row ?? null };
    },
    then(resolve: any) {
      resolve({ data: matches(), count: matches().length });
    },
  };
  return query;
});
vi.mock("../src/lib/supabase/server", () => ({ createAdminClient: () => ({ from }) }));
const req = (payload?: object) =>
  new Request(
    "https://local.test/api/cece/leads?tenantId=shop",
    payload ? { method: "POST", body: JSON.stringify(payload) } : {},
  );
const item = { name: "Maya", contact: "maya@example.test", source: "Instagram", stage: "New" };
beforeEach(() => {
  vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  rows.length = 0;
  role = "owner";
  from.mockClear();
});
it("denies non-owner reads and writes before access", async () => {
  role = "agent";
  expect((await GET(req())).status).toBe(403);
  expect((await POST(req({ items: [item] }))).status).toBe(403);
  expect(from).not.toHaveBeenCalled();
});
it("saves one encrypted source-specific spend, rejects stale changes and allows removal", async () => {
  const sale = { ...item, stage: "Won", amount: "500", currency: "PHP", cost: "200", campaign: "Winter" };
  await POST(req({ items: [sale] }));
  const read = async () => await (await GET(new Request(req().url + "&spend=1"))).json();
  const before = await read();
  const key = JSON.stringify([sale.source, sale.campaign]);
  expect(before.spend[key].basis).toBeTruthy();
  const spend = {
    source: sale.source,
    campaign: "Winter",
    basis: before.spend[key].basis,
    currency: "PHP",
    amount: "123.45",
  };
  for (const bad of [{ currency: "USD" }, { amount: "-3" }, { basis: "stale" }, { source: "Store" }])
    expect((await POST(req({ spend: { ...spend, ...bad } }))).ok).toBe(false);
  expect((await POST(req({ spend }))).status).toBe(200);
  expect(JSON.stringify(rows)).not.toContain("123.45");
  expect(await listNotes(tenantId)).toEqual([]);
  const result = await read();
  const saved = result.spend[key].saved;
  expect(saved).toMatchObject({ amount: "123.45", currency: "PHP", basis: spend.basis });
  expect(result.items).toHaveLength(1);
  expect((await POST(req({ spend }))).status).toBe(409);
  expect((await POST(req({ spend: { ...spend, version: saved.version, amount: "0" } }))).status).toBe(200);
  expect((await POST(req({ spend: { ...spend, version: saved.version, remove: true } }))).status).toBe(409);
  const lead = result.items[0];
  await POST(req({ id: lead.id, version: lead.version, item: { ...sale, cost: "300" } }));
  const fresh = (await read()).spend[key];
  expect(fresh.basis).not.toBe(fresh.saved.basis);
  expect(fresh.saved.amount).toBe("0");
  expect((await POST(req({ spend: { ...spend, version: fresh.saved.version, remove: true } }))).status).toBe(200);
  expect((await read()).spend[key].saved).toBeUndefined();
});
it("locks opt-out identity and refuses reactivation", async () => {
  await POST(req({ items: [{ ...item, stage: "Do not contact" }] }));
  const { id, version } = (await (await GET(req())).json()).items[0];
  expect((await POST(req({ id, version, item }))).status).toBe(400);
  expect(
    (await POST(req({ id, version, item: { ...item, stage: "Do not contact", contact: "other@example.test" } })))
      .status,
  ).toBe(400);
});
it("encrypts, isolates, excludes from notes and prevents stale changes", async () => {
  expect((await POST(req({ items: [item, item] }))).status).toBe(200);
  expect(rows).toHaveLength(1);
  expect(rows[0].tenant_id).toBe(tenantId);
  expect(JSON.stringify(rows)).not.toContain("Maya");
  const { items } = await (await GET(req())).json();
  expect(items[0].name).toBe("Maya");
  const { id, version } = items[0];
  expect(await listNotes(tenantId)).toEqual([]);
  expect(await updateNote(tenantId, id, "overwrite", "x")).toBeNull();
  expect(await deleteNote(tenantId, id)).toBe(false);
  expect((await POST(req({ id, version, item: { ...item, stage: "Qualified" } }))).status).toBe(200);
  expect((await POST(req({ id, version, remove: true }))).status).toBe(409);
  expect((await POST(req({ id, version: "v2", remove: true }))).status).toBe(200);
  expect(rows).toHaveLength(0);
});
