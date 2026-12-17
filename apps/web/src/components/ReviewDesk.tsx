"use client";
import { useEffect, useRef, useState } from "react";
import { analyse, columns, missing, money, snapshot, type Mapping, type Table, type Analysis } from "../lib/reports";
import { readReport } from "../lib/reportReader";
import { exportReport, type Format } from "../lib/reportExport";
import { nextRun, validate, type PublicTask, type Schedule, type Snapshot } from "../lib/reviewTasks";

const fields = {
  id: "Invoice or booking ID",
  name: "Customer",
  due: "Due date",
  total: "Invoice total",
  paid: "Amount paid",
  status: "Payment status",
  currency: "Currency",
  sale: "Sale date",
  cost: "Cost",
};
const formats: Format[] = ["xlsx", "docx", "pptx"];

export function ReportDesk({
  today,
  schedule,
  slug,
}: {
  today: string;
  slug: string;
  schedule: (snapshot: Snapshot) => void;
}) {
  const [tables, setTables] = useState<Table[]>([]);
  const [file, setFile] = useState("");
  const [index, select] = useState(0);
  const [map, setMap] = useState(columns([]));
  const [day, setDay] = useState(today);
  const [currency, setCurrency] = useState("PHP");
  const [format, setFormat] = useState("MDY");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Analysis>();
  const [busy, setBusy] = useState(false);
  const [canSchedule, setCanSchedule] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/cece/tasks?availability=1&tenantId=" + encodeURIComponent(slug), {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((res) => {
        if (!controller.signal.aborted) setCanSchedule(res.ok);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [slug]);
  const version = useRef(0);
  const table = tables[index];
  const source = (file + " · " + table?.name).slice(0, 200);
  const reset = () => {
    setError("");
    setResult(undefined);
  };
  async function load(input: File) {
    const seq = ++version.current;
    reset();
    setFile("");
    setTables([]);
    setBusy(true);
    try {
      const sheets = await readReport(input);
      if (seq !== version.current) return;
      if (!sheets[0]?.text && !sheets[0]?.rows.length) throw Error("No table found.");
      setFile(input.name);
      setTables(sheets);
      select(0);
      setMap(columns(sheets[0].rows[0] ?? []));
    } catch (e) {
      if (seq === version.current) setError(e instanceof Error ? e.message : "Cannot read file.");
    } finally {
      if (seq === version.current) setBusy(false);
    }
  }
  function download(ext: Format) {
    if (!result) return;
    const url = URL.createObjectURL(exportReport(ext, result, source, day));
    const a = document.createElement("a");
    a.href = url;
    a.download = "collections-" + day + "." + ext;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <section className="report-desk review-desk">
      <p>Files stay in this browser. Use values only, up to 5 MB and 1,000 rows. No macros, links or formulas.</p>
      <label>
        Choose a sales or collections report
        <input
          type="file"
          accept=".csv,.xlsx,.docx,.pptx"
          onChange={(e) => {
            const input = e.target.files?.[0];
            if (input) void load(input);
            e.target.value = "";
          }}
        />
      </label>
      {busy && <p role="status">Reading file…</p>}
      {error && <p role="alert">{error}</p>}
      {table && (
        <>
          <strong>{file}</strong>
          <label>
            Sheet, slide or table
            <select
              value={index}
              onChange={(e) => {
                const n = Number(e.target.value);
                select(n);
                setMap(columns(tables[n]!.rows[0] ?? []));
                reset();
              }}
            >
              {tables.map((t, i) => (
                <option key={i} value={i}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {table.text ? (
            <>
              <p>Text preview only. Select a table for analysis. Images, layout and pagination are omitted.</p>
              <pre>{table.text}</pre>
            </>
          ) : (
            <>
              <details open>
                <summary>Preview · {table.rows.length - 1} records</summary>
                <div className="report-preview" tabIndex={0}>
                  <table>
                    <tbody>
                      {table.rows.slice(0, 5).map((row, i) => (
                        <tr key={i}>
                          <th>{table.refs[i]}</th>
                          {row.map((cell, j) => (
                            <td key={j}>{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              <details open={missing(map).length > 0}>
                <summary>Check column mapping</summary>
                {(Object.keys(fields) as (keyof Mapping)[]).map((k) => (
                  <label key={k}>
                    {fields[k]}
                    <select
                      value={map[k]}
                      onChange={(e) => {
                        setMap({ ...map, [k]: Number(e.target.value) });
                        reset();
                      }}
                    >
                      <option value={-1}>Unmapped</option>
                      {table.rows[0]?.map((header, j) => (
                        <option key={j} value={j}>
                          {j + 1}. {header}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </details>
              {!!missing(map).length && <p role="status">Missing {missing(map).join(", ")}</p>}
              <label>
                Report as of
                <input
                  type="date"
                  value={day}
                  max={today}
                  onChange={(e) => {
                    setDay(e.target.value);
                    reset();
                  }}
                />
              </label>
              <label>
                Dates besides ISO and Excel
                <select
                  value={format}
                  onChange={(e) => {
                    setFormat(e.target.value);
                    reset();
                  }}
                >
                  <option value="MDY">Month / day / year</option>
                  <option value="DMY">Day / month / year</option>
                </select>
              </label>
              <label>
                Currency for blank cells
                <input
                  maxLength={3}
                  value={currency}
                  onChange={(e) => {
                    setCurrency(e.target.value.toUpperCase());
                    reset();
                  }}
                />
              </label>
              <p>
                Use one row per invoice. Repeated IDs count once. Conflicting amounts or status exclude the whole ID.
                Paid and cancelled items are excluded from follow-ups. Use decimal points and full payment amounts to
                date. Overdue means due before the report date.
              </p>
              <label className="review-consent">
                <input
                  type="checkbox"
                  aria-label="Confirm report"
                  checked={!!result}
                  disabled={!!missing(map).length || !day || day > today}
                  onChange={(e) => {
                    reset();
                    if (e.target.checked)
                      try {
                        setResult(analyse(table, map, day, currency, format));
                      } catch (err) {
                        setError((err as Error).message);
                      }
                  }}
                />
                I checked the dates, currency, payment status and columns.
              </label>
              {result && (
                <>
                  <h3>{result.summary}</h3>
                  <p>
                    As of {day}. {day < today ? "Older snapshot. " : ""}Verify balances before contacting customers. No
                    messages are sent.
                  </p>
                  {!!result.warnings.length && (
                    <details>
                      <summary>{result.warnings.length} rows to check</summary>
                      {result.warnings.map((w, i) => (
                        <p key={i}>{w}</p>
                      ))}
                    </details>
                  )}
                  <div className="review-buttons">
                    {formats.map((ext) => (
                      <button type="button" key={ext} onClick={() => download(ext)}>
                        Download {ext.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  {canSchedule ? (
                    <button
                      type="button"
                      disabled={!result.open.length}
                      onClick={() => schedule({ source, asOf: day, items: snapshot(result) })}
                    >
                      Schedule review
                    </button>
                  ) : (
                    <p>Scheduling unavailable. You can still download this report.</p>
                  )}
                  {!!result.sales.length && (
                    <details>
                      <summary>Monthly sales · accepted invoices</summary>
                      {result.sales.map((s) => (
                        <p key={s}>{s}</p>
                      ))}
                    </details>
                  )}
                  {result.actions.map((a) => (
                    <article key={a.ref}>
                      <strong>
                        {a.name} · {a.currency} {money(a.cents)}
                      </strong>
                      <p>
                        {a.id} · due {a.due} · row {a.ref}
                      </p>
                    </article>
                  ))}
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

const display = (iso: string | null, zone: string) =>
  iso ? new Date(iso).toLocaleString(undefined, { timeZone: zone, dateStyle: "medium", timeStyle: "short" }) : "—";
function initial(today: string): Schedule {
  const monday = new Date(today + "T00:00Z");
  monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
  return {
    title: "Collections review",
    start: monday.toISOString().slice(0, 10) + "T08:00",
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    repeat: "weekly",
  };
}
export function TaskDesk({
  slug,
  today,
  pending,
  clear,
  changed,
  openToday,
}: {
  openToday: () => void;
  slug: string;
  today: string;
  pending?: Snapshot;
  clear: () => void;
  changed: () => void;
}) {
  const [items, setItems] = useState<PublicTask[]>();
  const defaults = initial(today);
  const [draft, setDraft] = useState<Schedule>(defaults);
  const [edit, setEdit] = useState<Exclude<PublicTask, { unreadable: true }>>();
  const [confirm, setConfirm] = useState("");
  const [approved, approve] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rev, refresh] = useState(0);
  const url = "/api/cece/tasks?tenantId=" + encodeURIComponent(slug);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (document.hidden) return;
      try {
        const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.items)) throw Error(data.error);
        if (!controller.signal.aborted) {
          setItems(data.items);
          setError("");
        }
      } catch {
        if (!controller.signal.aborted) {
          setItems(undefined);
          setError("Scheduled tasks are unavailable. Check owner access and task storage.");
        }
      }
    }
    void load();
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", load);
    };
  }, [url, rev]);
  async function save(action: string, item?: PublicTask) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const snapshot = action === "create" && approved ? pending : undefined;
      const body = {
        action,
        id: item?.id,
        version: item?.version,
        approve: !!snapshot || draft.briefing === true,
        schedule: action === "create" || action === "edit" ? validate({ ...draft, snapshot }) : undefined,
      };
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw Error("Task not saved. Refresh and check permissions, time and storage.");
      if (action === "create" || action === "edit") {
        setDraft(initial(today));
        setEdit(undefined);
        approve(false);
        if (snapshot) clear();
      }
      setConfirm("");
      refresh((v) => v + 1);
      changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  let next: string | null = null;
  try {
    next = nextRun(validate(draft), Date.now());
  } catch {
    /* incomplete form */
  }
  if (!items)
    return (
      <section className="task-desk review-desk">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => refresh((v) => v + 1)}>Try again</button>
          </>
        ) : (
          <p role="status">Checking task access…</p>
        )}
      </section>
    );
  return (
    <section className="task-desk review-desk">
      <p>
        In-app results only. The server checks every 15 minutes when configured. Missed runs combine into one review. No
        calls or messages. Uploaded reports stay frozen.
      </p>
      {error && <p role="alert">{error}</p>}
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void save(edit ? "edit" : "create", edit);
        }}
      >
        {!pending &&
          !edit &&
          draft.title === defaults.title &&
          draft.start === defaults.start &&
          draft.repeat === defaults.repeat &&
          draft.zone === defaults.zone && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const first = new Date();
                first.setHours(8, 0, 0, 0);
                if (first.getTime() <= Date.now()) first.setDate(first.getDate() + 1);
                setDraft({
                  ...draft,
                  title: "Morning lead briefing",
                  start: first.toLocaleDateString("sv-SE") + "T08:00",
                  repeat: "daily",
                  briefing: true,
                });
              }}
            >
              Set up daily 8 AM lead briefing
            </button>
          )}
        <label>
          Review name
          <input
            required
            maxLength={90}
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </label>
        <label>
          First local run
          <input
            required
            type="datetime-local"
            value={draft.start}
            onChange={(e) => setDraft({ ...draft, start: e.target.value })}
          />
        </label>
        <label>
          Time zone
          <input
            required
            list="review-zones"
            value={draft.zone}
            onChange={(e) => setDraft({ ...draft, zone: e.target.value })}
          />
        </label>
        <datalist id="review-zones">
          {["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])].map((z) => (
            <option key={z}>{z}</option>
          ))}
        </datalist>
        <label>
          Repeat
          <select
            aria-label="Repeat"
            value={draft.repeat}
            onChange={(e) => setDraft({ ...draft, repeat: e.target.value as Schedule["repeat"] })}
          >
            <option value="once">Once</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </label>
        <p>
          {next
            ? "Next · " + display(next, draft.zone) + " · " + draft.zone
            : "Choose a valid future schedule and time zone."}
        </p>
        {pending && !edit ? (
          <>
            <p>
              {pending.source} · as of {pending.asOf} · {pending.items.length} open invoices. This snapshot ages and
              never syncs.
            </p>
            <label className="review-consent">
              <input
                type="checkbox"
                aria-label="Approve encrypted snapshot"
                checked={approved}
                onChange={(e) => approve(e.target.checked)}
              />
              Save the encrypted source label, report date, due dates, currencies and balances until cancellation. No
              file or customer list.
            </label>
            <button type="button" onClick={clear}>
              Discard snapshot
            </button>
          </>
        ) : edit ? (
          <p>
            {edit.schedule.briefing
              ? "Live lead briefing. Cancel to stop access."
              : edit.source
                ? "Editing schedule only. The snapshot stays unchanged."
                : "Reminder only."}
          </p>
        ) : (
          <>
            <label className="review-consent">
              <input
                type="checkbox"
                aria-label="Refresh leads at each run"
                checked={!!draft.briefing}
                onChange={(e) => setDraft({ ...draft, briefing: e.target.checked })}
              />
              Refresh leads at each run
            </label>
            <p>
              {draft.briefing
                ? "Read this workspace’s saved leads at run time, even with the app closed. Save the latest encrypted follow-up counts and balances by currency here. No names or contact details in the result. Pause or cancel anytime."
                : "Reminder only. Choose refresh for current follow-ups and payments, or use /reports for a fixed snapshot."}
            </p>
          </>
        )}
        <button disabled={busy || !next || (!!pending && !edit && !approved) || !items}>
          {edit ? "Save changes" : "Create task"}
        </button>
        {edit && (
          <button
            type="button"
            onClick={() => {
              setEdit(undefined);
              setDraft(initial(today));
            }}
          >
            Stop editing
          </button>
        )}
      </form>
      <button type="button" onClick={() => refresh((v) => v + 1)}>
        Refresh tasks
      </button>
      {items?.length === 0 && <p>No scheduled tasks</p>}
      {items?.map((t) => {
        const action = (key: string, label: string) => (
          <button type="button" disabled={busy} onClick={() => void save(key, t)}>
            {label}
          </button>
        );
        if (t.unreadable)
          return (
            <article key={t.id}>
              <p role="alert">Cannot read encrypted task · {t.state}. Check the encryption key or cancel this task.</p>
              {confirm === t.id ? (
                action("cancel", "Confirm cancellation")
              ) : (
                <button onClick={() => setConfirm(t.id)}>Cancel task</button>
              )}
            </article>
          );
        const zone = t.schedule.zone;
        return (
          <article key={t.id}>
            <strong>{t.schedule.title}</strong>
            <p>
              {!t.schedule.start
                ? "Unscheduled"
                : t.state === "active"
                  ? Date.parse(t.next_at!) <= Date.now()
                    ? "Overdue"
                    : "Upcoming"
                  : t.state}{" "}
              · {t.schedule.repeat} · {zone}
            </p>
            {t.state === "active" && <p>Next · {display(t.next_at, zone)}</p>}
            {t.schedule.briefing && <p>Live lead briefing · Saved workspace records at run time</p>}
            {t.source && (
              <p>
                {t.source} · as of {t.asOf} · {t.asOf! < today ? "Stale snapshot. Verify payments." : "Snapshot only."}
              </p>
            )}
            {t.last_at && (
              <p>
                Last · {display(t.last_at, zone)} · {t.result ?? "Marked done"}
              </p>
            )}
            {!!t.attempts && (
              <p role="alert">
                Run failed ({t.attempts}/3).{" "}
                {t.retry_at ? "Retry " + display(t.retry_at, zone) : "Check setup and resume."}
              </p>
            )}
            <div className="review-buttons">
              <button
                onClick={() => {
                  setEdit(t);
                  setDraft(t.schedule);
                  form.current?.querySelector("input")?.focus();
                }}
              >
                Edit
              </button>
              {t.state === "active" && action("pause", "Pause")}
              {t.schedule.start && (t.state === "paused" || t.state === "failed") && action("resume", "Resume")}
              {t.schedule.briefing && t.result && (
                <button type="button" onClick={openToday}>
                  Review current leads and payments
                </button>
              )}
              {(t.state === "active" || (t.state === "done" && t.result)) &&
                action("done", t.result ? "Clear last result" : "Mark done")}
              {confirm === t.id ? (
                <>
                  {action("cancel", "Confirm cancellation")}
                  <button onClick={() => setConfirm("")}>Keep task</button>
                </>
              ) : (
                <button onClick={() => setConfirm(t.id)}>Cancel task</button>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}
