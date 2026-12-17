import { createAdminClient } from "./supabase/server";
import { openSecret, sealSecret, secretBoxReady } from "./connections/secretBox";
import { listLeads } from "./leadStore";
import { tick, transition, validate, type Job, type Schedule, type PublicTask } from "./reviewTasks";

export function table() {
  const db = createAdminClient();
  if (!db || !secretBoxReady()) throw Error("Task storage unavailable");
  return db.from("owner_review_tasks");
}
export function seal(row: Job, key: "schedule" | "result", value: unknown) {
  return sealSecret(JSON.stringify({ tenant: row.tenant_id, id: row.id, key, value }));
}
export function read(row: Job, key: "schedule" | "result") {
  const v = JSON.parse(openSecret(key === "schedule" ? row.payload : row.result!) ?? "null");
  if (!v || v.tenant !== row.tenant_id || v.id !== row.id || v.key !== key) throw Error("Unreadable task");
  return v.value;
}
export async function commit(old: Job, next: Job) {
  const { id, tenant_id, ...changes } = next;
  const { data, error } = await table()
    .update(changes)
    .eq("tenant_id", old.tenant_id)
    .eq("id", old.id)
    .eq("version", old.version)
    .select("id");
  if (error) throw Error("Task update failed");
  return !!data?.length;
}
export async function listTasks(tenant: string): Promise<PublicTask[]> {
  const { data, error } = await table()
    .select("*")
    .eq("tenant_id", tenant)
    .neq("state", "cancelled")
    .order("next_at")
    .limit(100);
  if (error || !data) throw Error("Task list unavailable");
  return (data as Job[]).map((row): PublicTask => {
    const { tenant_id, payload, result, ...info } = row;
    try {
      const raw = read(row, "schedule");
      if (raw.start === "" && row.state === "paused")
        return { ...info, schedule: { title: raw.title, start: "", repeat: "once", zone: raw.zone }, result: null };
      const { snapshot, ...schedule } = validate(raw);
      return {
        ...info,
        schedule,
        source: snapshot?.source,
        asOf: snapshot?.asOf,
        result: result ? String(read(row, "result")) : null,
      };
    } catch {
      return { ...info, unreadable: true, result: null };
    }
  });
}
export async function taskAlerts(tenant: string) {
  const { data, error } = await table()
    .select("id,last_at,state")
    .eq("tenant_id", tenant)
    .neq("state", "cancelled")
    .or("result.not.is.null,state.eq.failed")
    .order("last_at", { ascending: false })
    .limit(30);
  // A web-only release can precede the optional scheduler migration.
  if (error?.code === "PGRST205" || error?.code === "42P01") return [];
  if (error) throw Error("Tasks unavailable");
  return data ?? [];
}
export async function changeTask(
  tenant: string,
  input: { action: string; id?: string; version?: number; schedule?: Schedule; approve?: boolean },
  now: number,
) {
  const { action, id, version, schedule } = input;
  if (!["create", "edit", "pause", "resume", "done", "cancel"].includes(action)) return false;
  if (action === "create") {
    if (!schedule || ((schedule.snapshot || schedule.briefing) && input.approve !== true)) return false;
    const s = validate(schedule);
    const { count, error } = await table()
      .select("id", { head: true, count: "exact" })
      .eq("tenant_id", tenant)
      .neq("state", "cancelled");
    if (error || count === null || count >= 100) return false;
    const row = transition(
      {
        id: crypto.randomUUID(),
        tenant_id: tenant,
        version: 0,
        payload: "",
        result: null,
        next_at: null,
        retry_at: null,
        attempts: 0,
        last_at: null,
        state: "active",
      },
      s,
      action,
      now,
    );
    row.payload = seal(row, "schedule", s);
    return !(await table().insert(row)).error;
  }
  if (typeof id !== "string" || !Number.isInteger(version)) return false;
  const { data, error } = await table()
    .select("*")
    .eq("tenant_id", tenant)
    .eq("id", id)
    .eq("version", version!)
    .maybeSingle();
  if (error || !data || data.state === "cancelled") return false;
  const old = data as Job;
  if (syncInProgress(old, now)) return false;
  if (action === "cancel")
    return commit(old, {
      ...old,
      version: old.version + 1,
      payload: "",
      result: null,
      state: "cancelled",
      next_at: null,
      retry_at: null,
    });
  if (
    (action === "pause" && old.state !== "active") ||
    (action === "resume" && !["paused", "failed"].includes(old.state))
  )
    return false;
  const stored = read(old, "schedule");
  if (!stored.start && action !== "edit") return false;
  const original = stored.start ? validate(stored) : stored;
  const s =
    action === "edit" ? validate({ ...schedule!, snapshot: original.snapshot, briefing: original.briefing }) : original;
  const next = transition(old, s, action, now);
  if (action === "edit") next.payload = seal(next, "schedule", { ...s, card: stored.card, links: stored.links });
  return commit(old, next);
}

function syncInProgress(row: Job, now: number) {
  try {
    return read(row, "schedule").syncUntil > now;
  } catch {
    return false;
  } // Unreadable records must still support cancellation and retry handling.
}
export async function sweepTasks(now: number) {
  const iso = new Date(now).toISOString();
  const { data, error } = await table()
    .select("*")
    .eq("state", "active")
    .lte("next_at", iso)
    .or("retry_at.is.null,retry_at.lte." + iso)
    .order("next_at")
    .limit(50);
  if (error || !data) throw Error("Scheduler unavailable");
  const reads = new Map<string, ReturnType<typeof listLeads>>();
  function load(tenant: string) {
    const value = reads.get(tenant) ?? listLeads(tenant);
    reads.set(tenant, value);
    return value;
  }
  const results = await Promise.allSettled(
    (data as Job[])
      .filter((row) => !syncInProgress(row, now))
      .map((row) =>
        tick(
          row,
          now,
          () => read(row, "schedule"),
          (text) => seal(row, "result", text),
          commit,
          load,
        ),
      ),
  );
  if (results.some((r) => r.status === "rejected")) throw Error("Task commit failed");
  return results.filter((r) => r.status === "fulfilled" && r.value).length;
}
