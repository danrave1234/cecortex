"use client";

import { useEffect, useRef, useState } from "react";
import { blank, deadline, priorities, stages, type Item, type Provider } from "../lib/boards";

type Preview = { mode: string; remote?: { title: string; due: string }; account: string; approval: string };
const providers = { google: "Google Calendar", outlook: "Outlook Calendar" };
const modes: Record<string, string> = {
  create: "New deadline",
  missing: "Event missing or deleted. No changes made.",
  push: "Task changed",
  pull: "Calendar changed",
  conflict: "Both versions differ. Choose which to keep.",
  equal: "Versions match",
};
function monthOf(date: Date) {
  return date.toISOString().slice(0, 7);
}
const empty = (): Item => ({
  ...blank,
  zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  id: "",
  version: 0,
  title: "",
});

export function BoardDesk({ slug, calendar, today }: { slug: string; calendar: boolean; today: string }) {
  const [items, setItems] = useState<Item[]>();
  const [board, setBoard] = useState("");
  const [view, setView] = useState(calendar ? "Calendar" : "Kanban");
  // The two lenses share the same mounted board so edits survive switching views.
  useEffect(() => {
    setView(calendar ? "Calendar" : "Kanban");
  }, [calendar]);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState("");
  const [draft, setDraft] = useState<Item>();
  const [sync, setSync] = useState<Item>();
  const [provider, setProvider] = useState<Provider>("google");
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, reload] = useState(0);
  const title = useRef<HTMLInputElement>(null);
  const syncHeading = useRef<HTMLHeadingElement>(null);
  const url = "/api/cece/boards?tenantId=" + encodeURIComponent(slug);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (document.hidden) return;
      try {
        const res = await fetch(url, { cache: "no-store", signal: controller.signal });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.items)) throw Error(data.error || "Boards unavailable.");
        if (!controller.signal.aborted) {
          setItems(data.items);
          setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setItems(undefined);
          setDraft(undefined);
          setSync(undefined);
          setError((e as Error).message);
        }
      }
    }
    void load();
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", load);
    };
  }, [url, revision]);
  useEffect(() => {
    if (draft) title.current?.focus();
  }, [draft?.id]);
  useEffect(() => {
    if (sync) syncHeading.current?.focus();
  }, [sync?.id]);
  const boards = Array.from(new Set(["Inbox", ...(items ?? []).map((t) => t.board)]));
  const rows = (items ?? [])
    .filter((t) => !board || t.board === board)
    .sort((a, b) => (a.due || "z").localeCompare(b.due || "z"));
  const overdue = rows.filter((t) => deadline(t) === "Overdue").length;
  const due = rows.filter((t) => typeof t.due === "string" && t.due.startsWith(month));
  function back() {
    setDraft(undefined);
    setSync(undefined);
    setPreview(undefined);
    setError("");
  }
  async function change(action: string, item: Item) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { id, version, title, board, owner, status, priority, due, zone } = item;
      const body =
        action === "edit" || action === "create"
          ? { action, id, version, title, card: { board, owner, status, priority, due, zone } }
          : { action, id, version, provider, approval: preview?.approval };
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "Could not save.");
      if (action === "preview") {
        setPreview(data);
        return;
      }
      if (draft) {
        setBoard(board);
        setDay("");
        if (due) setMonth(due.slice(0, 7));
      }
      setNotice(
        action === "unlink" ? "Link removed. The calendar event was kept." : sync ? "Sync confirmed." : "Task saved.",
      );
      back();
      reload((n) => n + 1);
    } catch (e) {
      setPreview(undefined);
      if (sync) {
        setSync(undefined);
        setNotice((e as Error).message + " Open Sync again to compare the latest versions.");
        reload((n) => n + 1);
      } else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function row(t: Item) {
    return (
      <article key={t.id}>
        <small>
          {t.board} · {t.priority} priority
        </small>
        <strong>{t.title}</strong>
        <span>{t.owner || "Unassigned"}</span>
        {t.reminder && <small>{t.reminder}</small>}
        <span data-due={deadline(t)}>
          {deadline(t)} {t.due} {t.due && t.zone}
        </span>
        <select
          aria-label={"Move " + t.title}
          disabled={busy}
          value={t.status}
          onChange={(e) => void change("edit", { ...t, status: e.target.value as Item["status"] })}
        >
          {stages.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <div className="review-buttons">
          <button
            disabled={busy}
            onClick={() => {
              setNotice("");
              setDraft(t);
            }}
          >
            Edit
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setNotice("");
              setSync(t);
              setProvider("google");
            }}
          >
            Sync
          </button>
        </div>
      </article>
    );
  }
  function group(name: string, list: Item[]) {
    return (
      <section key={name}>
        <h3>
          {name} · {list.length}
        </h3>
        {list.map(row)}
      </section>
    );
  }
  function shift(n: number) {
    const d = new Date(month + "-01T00:00Z");
    d.setUTCMonth(d.getUTCMonth() + n);
    setMonth(monthOf(d));
    setDay("");
  }
  const first = new Date(month + "-01T00:00Z");
  const dates = Array.from(
    { length: new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate() },
    (_, i) => month + "-" + String(i + 1).padStart(2, "0"),
  );
  if (!items)
    return (
      <section className="board-desk review-desk" aria-label="Workspace boards">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => reload((n) => n + 1)}>Try again</button>
          </>
        ) : (
          <p role="status">Checking board access…</p>
        )}
      </section>
    );
  return (
    <section className="board-desk review-desk" aria-label="Workspace boards">
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void change(draft.id ? "edit" : "create", draft);
          }}
        >
          <h3>{draft.id ? "Edit task" : "New task"}</h3>
          <label>
            Task title
            <input
              required
              ref={title}
              value={draft.title}
              maxLength={90}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            Board name
            <input
              required
              list="board-names"
              maxLength={48}
              value={draft.board}
              onChange={(e) => setDraft({ ...draft, board: e.target.value })}
            />
          </label>
          <datalist id="board-names">
            {boards.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </datalist>
          <p>Type a new name to create a board or choose an existing board. Empty boards disappear.</p>
          <label>
            Owner
            <input maxLength={60} value={draft.owner} onChange={(e) => setDraft({ ...draft, owner: e.target.value })} />
          </label>
          <label>
            Priority
            <select
              value={draft.priority}
              onChange={(e) => setDraft({ ...draft, priority: e.target.value as Item["priority"] })}
            >
              {priorities.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select
              value={draft.status}
              onChange={(e) => setDraft({ ...draft, status: e.target.value as Item["status"] })}
            >
              {stages.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            All-day deadline
            <input type="date" value={draft.due} onChange={(e) => setDraft({ ...draft, due: e.target.value })} />
          </label>
          <label>
            Time zone
            <input
              required
              list="board-zones"
              value={draft.zone}
              onChange={(e) => setDraft({ ...draft, zone: e.target.value })}
            />
          </label>
          <datalist id="board-zones">
            {["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])].map((z) => (
              <option key={z}>{z}</option>
            ))}
          </datalist>
          <p>Use /tasks to schedule reminders. Changing a deadline or status leaves reminders unchanged.</p>
          <button disabled={busy}>Save task</button>
          <button type="button" disabled={busy} onClick={back}>
            Cancel
          </button>
        </form>
      ) : sync ? (
        <section className="board-sync">
          <h3 tabIndex={-1} ref={syncHeading}>
            Compare calendar
          </h3>
          <p>Manual sync for one all-day deadline. Only title and date are shared. Check again to see new changes.</p>
          <label>
            Calendar
            <select
              disabled={busy}
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as Provider);
                setPreview(undefined);
                setError("");
              }}
            >
              <option value="google">Google Calendar</option>
              <option value="outlook">Outlook Calendar</option>
            </select>
          </label>
          <p>
            {provider === "google"
              ? "Requires event access through Connections."
              : "Requires a Microsoft 365 mailbox configured by the operator."}
          </p>
          <strong>
            Workspace · {sync.title} · {sync.due || "Unscheduled"} · {sync.zone}
          </strong>
          <p>
            Last confirmed ·{" "}
            {sync.confirmed?.[provider] ? new Date(sync.confirmed[provider]!).toLocaleString() : "Never"}
          </p>
          {!sync.due && <p>Add a deadline first. Clearing a date never deletes an event.</p>}
          <button disabled={busy || !sync.due} onClick={() => void change("preview", sync)}>
            Compare with {providers[provider]}
          </button>
          {preview && (
            <>
              <strong>{modes[preview.mode]}</strong>
              <p>
                {preview.account} ·{" "}
                {preview.remote ? preview.remote.title + " · " + preview.remote.due : "No linked event found"}
              </p>
              {["create", "push", "conflict"].includes(preview.mode) && (
                <button disabled={busy} onClick={() => void change("push", sync)}>
                  Approve {preview.mode === "create" ? "creation" : "update"} in {providers[provider]}
                </button>
              )}
              {["pull", "conflict"].includes(preview.mode) && (
                <button disabled={busy} onClick={() => void change("pull", sync)}>
                  Apply calendar version to task
                </button>
              )}
              {preview.mode === "equal" && (
                <button disabled={busy} onClick={() => void change("confirm", sync)}>
                  Confirm match
                </button>
              )}
            </>
          )}
          {sync.confirmed?.[provider] && (
            <button disabled={busy} onClick={() => void change("unlink", sync)}>
              Unlink and keep event
            </button>
          )}
          <button disabled={busy} onClick={back}>
            Back to board
          </button>
        </section>
      ) : (
        <>
          <div className="board-bar">
            <select
              aria-label="Choose board"
              value={board}
              onChange={(e) => {
                setBoard(e.target.value);
                setDay("");
              }}
            >
              <option value="">All boards</option>
              {boards.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
            <button
              disabled={!items || busy}
              onClick={() => {
                setNotice("");
                setDraft({ ...empty(), board: board || "Inbox", due: day });
              }}
            >
              New task
            </button>
            <button
              disabled={busy}
              onClick={() => {
                setBoard("");
                reload((n) => n + 1);
              }}
            >
              Refresh
            </button>
          </div>
          <div className="board-views">
            {["Kanban", "Calendar", "Overview"].map((v) => (
              <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
                {v}
              </button>
            ))}
          </div>
          <p role="status">
            {!items
              ? error
                ? ""
                : "Loading…"
              : rows.length +
                " tasks · " +
                overdue +
                " overdue · " +
                rows.filter((t) => t.status === "Done").length +
                " done"}
          </p>
          {view === "Kanban" ? (
            <div className="board-lanes">
              {stages.map((s) =>
                group(
                  s,
                  rows.filter((t) => t.status === s),
                ),
              )}
            </div>
          ) : view === "Calendar" ? (
            <>
              <div className="board-views">
                <button onClick={() => shift(-1)}>Previous</button>
                <button
                  onClick={() => {
                    setMonth(today.slice(0, 7));
                    setDay("");
                  }}
                >
                  {month} · Today
                </button>
                <button onClick={() => shift(1)}>Next</button>
              </div>
              <div className="board-days">
                {["M", "T", "W", "Th", "F", "Sa", "Su"].map((s) => (
                  <small key={s}>{s}</small>
                ))}
                {dates.map((date, i) => {
                  const count = due.filter((t) => t.due === date).length;
                  return (
                    <button
                      key={date}
                      style={!i ? { gridColumnStart: ((first.getUTCDay() + 6) % 7) + 1 } : undefined}
                      aria-label={date + ", " + count + " tasks"}
                      aria-pressed={day === date}
                      onClick={() => setDay(day === date ? "" : date)}
                    >
                      {i + 1}
                      {count > 0 && <b>{count}</b>}
                    </button>
                  );
                })}
              </div>
              {group(day || month, day ? due.filter((t) => t.due === day) : due)}
              {group(
                "Unscheduled",
                rows.filter((t) => !t.due),
              )}
            </>
          ) : (
            <>
              {group(
                "Deadlines",
                rows.filter((t) => t.due),
              )}
              {group(
                "Unscheduled",
                rows.filter((t) => !t.due),
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
