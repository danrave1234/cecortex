import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { GET as boardList, POST as boardWrite } from "../src/app/api/cece/boards/route";
import { boardAnswer } from "../src/lib/boards";
vi.mock("../src/lib/connections/google", () => ({
  boardGoogleGrant: async () => ({ token: "mock", account: "user@example.test" }),
}));
import { GET, POST } from "../src/app/api/cece/tasks/route";
import { POST as sweep } from "../src/app/api/internal/reviews/route";
import { taskAlerts } from "../src/lib/reviewStore";
import type { Job } from "../src/lib/reviewTasks";

const access = vi.hoisted(() => ({ owner: vi.fn(), auth: vi.fn() }));
vi.mock("../src/lib/ceceAccess", () => ({ resolveWorkspace: access.owner, authorizeCeceRequest: access.auth }));
const rows: Job[] = [];
function store() {
  const filters: ((r: Job) => boolean)[] = [];
  let changes: Partial<Job> | null = null;
  const query = {
    select: () => query,
    eq: (k: keyof Job, v: unknown) => {
      filters.push((r) => r[k] === v);
      return query;
    },
    neq: (k: keyof Job, v: unknown) => {
      filters.push((r) => r[k] !== v);
      return query;
    },
    lte: (_: string, v: string) => {
      filters.push((r) => !!r.next_at && r.next_at <= v);
      return query;
    },
    order: () => query,
    or: () => query,
    limit: () => query,
    update: (patch: Partial<Job>) => {
      changes = patch;
      return query;
    },
    insert: (r: Job) => {
      rows.push({ ...r });
      return { error: null };
    },
    maybeSingle: () => ({ data: rows.find((r) => filters.every((f) => f(r))) }),
    then: (resolve: (x: object) => void) => {
      const data = rows.filter((r) => filters.every((f) => f(r)));
      if (changes) data.forEach((r) => Object.assign(r, changes));
      resolve({ data, count: data.length });
    },
  };
  return query;
}
vi.mock("../src/lib/supabase/server", () => ({ createAdminClient: () => ({ from: store }) }));
const url = "https://local.test/api/cece/tasks?tenantId=slug";
const schedule = {
  title: "Synthetic rental",
  repeat: "weekly",
  zone: "Asia/Manila",
  start: "2026-12-14T08:00",
  snapshot: {
    source: "rent.csv",
    asOf: "2026-12-10",
    items: [{ due: "2026-12-12", currency: "PHP", cents: 6000, customer: "DO NOT STORE" }],
  },
};
const request = (body: object) => POST(new Request(url, { method: "POST", body: JSON.stringify(body) }));
const create = () => request({ action: "create", schedule, approve: true });
const run = () => sweep(new Request(url, { method: "POST", headers: { authorization: "Bearer " + "s".repeat(36) } }));
const list = async () => (await (await GET(new Request(url))).json()).items;
beforeEach(() => {
  rows.length = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-13T00:00Z"));
  vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("CECORTEX_REVIEW_SECRET", "s".repeat(36));
  access.auth.mockResolvedValue({ ok: true, user: { userId: "owner" } });
  access.owner.mockResolvedValue({ tenantId: "alpha", role: "owner", memoryAccess: "manage" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
it("requires owner management access and explicit approval", async () => {
  expect((await request({ action: "create", schedule })).status).toBe(409);
  for (const member of [null, { role: "agent", memoryAccess: "manage" }, { role: "owner", memoryAccess: "read" }]) {
    access.owner.mockResolvedValue(member);
    expect((await create()).status).toBe(403);
  }
  expect(rows).toHaveLength(0);
  expect((await sweep(new Request(url))).status).toBe(403);
});
it("runs the actual scheduled endpoint twice without duplicate results, binds tenant and clears on cancellation", async () => {
  expect((await create()).ok).toBe(true);
  const item = rows[0]!;
  expect(JSON.stringify(item)).not.toMatch(/Synthetic|rent\.csv|customer|DO NOT STORE/);
  expect((await list())[0].schedule.snapshot).toBeUndefined();
  access.owner.mockResolvedValue({ tenantId: "beta", role: "owner", memoryAccess: "manage" });
  expect(await list()).toEqual([]);
  const change = (action: string) => request({ action, id: item.id, version: item.version });
  expect((await change("cancel")).status).toBe(409);
  access.owner.mockResolvedValue({ tenantId: "alpha", role: "owner", memoryAccess: "manage" });
  await change("pause");
  vi.setSystemTime(new Date("2026-12-15T03:00Z"));
  expect(await (await run()).json()).toEqual({ processed: 0 });
  await change("resume");
  vi.setSystemTime(new Date("2026-12-28T00:15Z"));
  expect(await (await run()).json()).toEqual({ processed: 1 });
  expect(await (await run()).json()).toEqual({ processed: 0 });
  expect(item.result).not.toContain("PHP");
  expect((await list())[0].result).toContain("PHP 60.00");
  expect(await taskAlerts("beta")).toEqual([]);
  await change("cancel");
  expect(await list()).toEqual([]);
  expect(item.payload).toBe("");
  expect(item.result).toBeNull();
});
it("edits with optimistic concurrency and completes one-time tasks", async () => {
  await create();
  const item = rows[0]!;
  const edit = {
    action: "edit",
    version: 1,
    id: item.id,
    schedule: { ...schedule, repeat: "once", title: "Agency retainer" },
  };
  expect((await request(edit)).ok).toBe(true);
  expect((await request(edit)).status).toBe(409);
  expect((await list())[0].schedule.title).toBe("Agency retainer");
  await request({ action: "done", id: item.id, version: item.version });
  expect(item.state).toBe("done");
  expect(item.next_at).toBeNull();
});
it("isolates unreadable ciphertext and allows its owner to cancel after failed runs", async () => {
  await create();
  const bad = rows[0]!;
  bad.payload = "corrupt";
  await create();
  for (const minute of [0, 15, 45]) {
    vi.setSystemTime(Date.parse("2026-12-14T00:00Z") + minute * 60000);
    await run();
  }
  expect(bad.state).toBe("failed");
  const tasks = await list();
  expect(tasks).toHaveLength(2);
  expect(tasks[0].unreadable).toBe(true);
  expect(tasks[1].result).toContain("PHP 60.00");
  expect((await request({ action: "cancel", id: bad.id, version: bad.version })).ok).toBe(true);
});
const boardRequest = (body: object) => boardWrite(new Request(url, { method: "POST", body: JSON.stringify(body) }));
const cards = async () => (await (await boardList(new Request(url))).json()).items;
const card = {
  board: "Rentals",
  owner: "Jo",
  status: "Doing",
  priority: "High",
  due: "2026-12-14",
  zone: "Asia/Manila",
};
it("uses the same encrypted task in boards, scheduler and working memory", async () => {
  await create();
  const first = (await cards())[0];
  const edit = { action: "edit", id: first.id, version: first.version, title: "Rent", card };
  expect((await boardRequest(edit)).ok).toBe(true);
  expect((await boardRequest(edit)).status).toBe(409);
  expect((await list())[0].schedule.title).toBe("Rent");
  vi.setSystemTime(new Date("2026-12-14T00:30Z"));
  await run();
  expect((await cards())[0].status).toBe("Doing");
  expect((await list())[0].result).toContain("PHP 60.00");
  expect(boardAnswer("Who owns Rent?", await cards())).toContain("Jo");
  access.owner.mockResolvedValue({ tenantId: "beta", role: "owner", memoryAccess: "manage" });
  expect(await cards()).toEqual([]);
  expect((await boardRequest({ ...edit, version: rows[0]!.version })).status).toBe(409);
  access.owner.mockResolvedValue({ tenantId: "alpha", role: "agent", memoryAccess: "manage" });
  expect((await boardList(new Request(url))).status).toBe(403);
});
it("adds a schedule to an unscheduled board task without copying it", async () => {
  await boardRequest({ action: "create", title: "Bookings", card: { ...card, due: "" } });
  const entry = (await list())[0];
  expect(entry.next_at).toBeNull();
  await request({
    action: "edit",
    id: entry.id,
    version: entry.version,
    schedule: { ...schedule, snapshot: undefined },
  });
  expect(rows).toHaveLength(1);
  expect((await cards())[0]).toMatchObject({ id: entry.id, due: "", board: "Rentals" });
  expect((await list())[0].next_at).toBeTruthy();
});
it("requires approval tied to both versions, detects drift, imports and unlinks without deletes", async () => {
  await boardRequest({ action: "create", title: "Bookings", card });
  const r = rows[0]!;
  let event: any = null;
  const writes: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, opt: RequestInit) => {
      if (opt.method !== "GET") {
        writes.push(opt.method!);
        event = { ...JSON.parse(String(opt.body)), etag: "a" };
      }
      return event ? Response.json(event) : new Response(null, { status: 404 });
    }),
  );
  const act = (action: string, approval?: string) =>
    boardRequest({ id: r.id, version: r.version, provider: "google", action, approval });
  const preview = async () => await (await act("preview")).json();
  expect((await act("push")).ok).toBe(false);
  const p = await preview();
  expect(p.mode).toBe("create");
  expect(writes).toEqual([]);
  expect((await act("push", p.approval)).ok).toBe(true);
  expect((await act("push", p.approval)).ok).toBe(false);
  expect((await cards())[0].confirmed.google).toBeTruthy();
  event.summary = "New title";
  const changed = await preview();
  expect(changed.mode).toBe("pull");
  event.etag = "b";
  expect((await act("pull", changed.approval)).ok).toBe(false);
  await act("pull", (await preview()).approval);
  expect((await list())[0].schedule.title).toBe("New title");
  await act("unlink");
  expect((await cards())[0].confirmed).toEqual({});
  expect(writes).toEqual(["POST"]);
});
