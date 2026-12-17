import { blank, clean, parseCard, type Card, type Item, type Provider } from "./boards";
import { type Job, type Schedule } from "./reviewTasks";
import { table, commit, read, seal } from "./reviewStore";
import { adapter, calendarGrant, compare, fingerprint, CalendarError, type Link } from "./boardCalendar";
import { openSecret, sealSecret } from "./connections/secretBox";
import { localDay } from "./localTime";

type Stored = Schedule & {
  syncUntil?: number;
  card?: Card & { followSchedule?: boolean };
  links?: Partial<Record<Provider, Link>>;
};
function cardOf(s: Stored, row: Job) {
  if (s.card && !s.card.followSchedule) return parseCard(s.card);
  const due =
    row.state === "paused" ? "" : row.next_at ? localDay(s.zone, new Date(row.next_at)) : s.start.slice(0, 10);
  return parseCard({
    ...(s.card ?? blank),
    zone: s.zone,
    due,
    status: s.card?.status ?? (row.state === "done" ? "Done" : "To do"),
  });
}
export async function boardItems(tenant: string, user: string): Promise<Item[]> {
  const { data, error } = await table().select("*").eq("tenant_id", tenant).neq("state", "cancelled").limit(100);
  if (error || !data) throw Error("Storage unavailable");
  return (data as Job[]).map((row) => {
    const s: Stored = read(row, "schedule");
    const confirmed: Item["confirmed"] = {};
    for (const p of ["google", "outlook"] as const) {
      const link = s.links?.[p];
      if (link?.user === user) confirmed[p] = link.confirmed;
    }
    const reminder = !s.start
      ? "No reminder"
      : row.state === "paused"
        ? "Reminder paused"
        : row.state === "active"
          ? "Review scheduled"
          : row.state === "failed"
            ? "Review failed"
            : "Review completed";
    return { ...cardOf(s, row), reminder, id: row.id, version: row.version, title: s.title, confirmed };
  });
}
type Input = {
  action: string;
  id?: string;
  version?: number;
  card?: Card;
  title?: string;
  provider?: Provider;
  approval?: string;
};
const stale = () => new CalendarError("Task or calendar changed. Reload and compare again.");
export async function boardChange(tenant: string, user: string, input: Input) {
  const { id, version, action, provider } = input;
  if (action === "create") {
    const card = parseCard(input.card!);
    const { count, error } = await table()
      .select("id", { head: true, count: "exact" })
      .eq("tenant_id", tenant)
      .neq("state", "cancelled");
    if (error || count === null || count >= 100) throw new CalendarError("Check storage or the 100 task limit.");
    const row: Job = {
      id: crypto.randomUUID(),
      tenant_id: tenant,
      state: "paused",
      version: 1,
      payload: "",
      next_at: null,
      last_at: null,
      retry_at: null,
      attempts: 0,
      result: null,
    };
    row.payload = seal(row, "schedule", {
      title: clean(input.title!),
      zone: card.zone,
      start: "",
      repeat: "once",
      card,
    });
    if ((await table().insert(row)).error) throw Error("Insert failed");
    return { ok: true };
  }
  if (!id || typeof id !== "string" || !Number.isInteger(version)) throw stale();
  const { data, error } = await table()
    .select("*")
    .eq("tenant_id", tenant)
    .eq("id", id)
    .eq("version", version!)
    .maybeSingle();
  if (error || !data || data.state === "cancelled") throw stale();
  const old = data as Job;
  const s: Stored = read(old, "schedule");
  if ((s.syncUntil ?? 0) > Date.now()) throw new CalendarError("Calendar sync in progress. Refresh in 30 seconds.");
  delete s.syncUntil;
  let current = old;
  const save = async () => {
    if (!(await commit(current, { ...current, version: current.version + 1, payload: seal(current, "schedule", s) })))
      throw stale();
    return { ok: true };
  };
  if (action === "edit") {
    const previous = cardOf(s, old);
    const edited = parseCard(input.card!);
    // Moving a card must not pin a recurring review to its current occurrence.
    const follows = (!s.card || s.card.followSchedule) && edited.due === previous.due && edited.zone === previous.zone;
    s.card = follows ? { ...edited, followSchedule: true } : edited;
    s.title = clean(input.title!);
    return save();
  }
  if (provider !== "google" && provider !== "outlook") throw stale();
  const card = cardOf(s, old);
  const link = s.links?.[provider];
  if (link && link.user !== user) throw new CalendarError("Another owner linked this task.");
  if (action === "unlink") {
    if (s.links) delete s.links[provider];
    return save();
  }
  const grant = await calendarGrant(provider, user, tenant);
  const account = fingerprint(grant.account);
  if (link && link.account !== account)
    throw new CalendarError("Calendar account changed. Reconnect the original account or unlink first.");
  const api = adapter(
    provider,
    grant.token,
    grant.mailbox,
    card.zone,
    fingerprint(tenant, user, id, provider, account),
  );
  const local = { title: s.title, due: card.due, zone: card.zone };
  const remote = await api.get(link?.id);
  const mode = compare(local, link?.base, remote);
  const digest = fingerprint(tenant, user, id, version, provider, account, local, remote, mode);
  if (action === "preview") {
    return {
      mode,
      remote: remote && { title: remote.title, due: remote.due },
      account: grant.account,
      approval: sealSecret(JSON.stringify({ digest, until: Date.now() + 300000 })),
    };
  }
  const proof = JSON.parse(openSecret(input.approval ?? "") ?? "null");
  if (proof?.digest !== digest || proof.until < Date.now() || mode === "missing") throw stale();
  let saved = remote;
  if (action === "push" && ["create", "push", "conflict"].includes(mode)) {
    // Consume the approval before dispatch. A short lease also covers fresh readers.
    const syncUntil = Date.now() + 30000;
    const claim = { ...old, version: old.version + 1, payload: seal(old, "schedule", { ...s, syncUntil }) };
    if (!(await commit(old, claim))) throw stale();
    current = claim;
    if (Date.now() + 12000 >= syncUntil || proof.until < Date.now()) throw stale();
    try {
      saved = await api.write(local, remote);
    } catch (e) {
      // Never retry a possibly successful create. Release only our version.
      try {
        await save();
      } catch {
        /* Lease expires if storage is unavailable. */
      }
      if (e instanceof CalendarError) throw e;
      throw new CalendarError("Calendar update unconfirmed. Check the event and compare again before retrying.");
    }
  } else if (action === "pull" && remote && ["pull", "conflict"].includes(mode)) {
    s.title = remote.title;
    s.card = parseCard({ ...card, due: remote.due });
  } else if (action !== "confirm" || mode !== "equal") throw stale();
  if (!saved) throw stale();
  s.links = {
    ...s.links,
    [provider]: {
      id: saved.id,
      base: { title: saved.title, due: saved.due, zone: card.zone },
      user,
      account,
      confirmed: new Date().toISOString(),
    },
  };
  try {
    return await save();
  } catch (e) {
    if (action === "push")
      throw new CalendarError(
        "Calendar was updated, but the board link could not be confirmed. Check the event and compare again in 30 seconds.",
      );
    throw e;
  }
}
