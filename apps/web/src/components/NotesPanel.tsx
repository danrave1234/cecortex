"use client";

import { BusinessBrief } from "./BusinessBrief";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

interface Note {
  id: string;
  title: string;
  body: string;
  source: "assistant" | "user";
  createdAt: string;
  updatedAt: string;
}

const NOTE_ERRORS: Record<string, string> = {
  notes_full: "Notes are full (500). Delete some to add more.",
  notes_unavailable: "Notes could not be reached. Try again in a moment.",
};

const STRATEGY_FIELDS = [
  ["Goal", "Increase weekday bookings"],
  ["Audience", "Returning customers"],
  ["Proposed action", "Test a weekday bundle"],
  ["Success metric", "Weekday utilization: 45% to 55%"],
  ["Baseline", "45"],
  ["Target", "55"],
  ["Latest", "48"],
  ["Budget cap", "PHP 2,000"],
  ["Owner", "Sales lead"],
  ["Review date", ""],
] as const;

function errorText(code: unknown, fallback: string): string {
  return typeof code === "string" ? (NOTE_ERRORS[code] ?? code) : fallback;
}

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * The user's notes: what they asked Cece to write down and what they typed themselves. They can
 * add, edit and delete every one; Cece reads the recent ones when they ask what they noted.
 */
export function NotesPanel({
  initialView = "notes",
  tenantSlug,
  assistantName,
  refreshKey,
  onLoaded,
}: {
  initialView?: "notes" | "brief" | "strategy";
  tenantSlug: string;
  assistantName: string;
  /** Changes when Cece saves a note, so the list re-reads. */
  refreshKey: number;
  onLoaded?: (notes: Note[]) => void;
}) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const strategy = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (initialView !== "strategy" || !strategy.current) return;
    strategy.current.open = true;
    const frame = requestAnimationFrame(() => strategy.current?.querySelector<HTMLInputElement>('input[name="Goal"]')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [initialView]);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<{ id: string; title: string; body: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const query = `tenantId=${encodeURIComponent(tenantSlug)}`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/cece/notes?${query}`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { notes?: Note[]; error?: string };
      if (!res.ok) throw new Error(errorText(data.error, "Notes could not be loaded."));
      setNotes(data.notes ?? []);
      setError(null);
      onLoaded?.(data.notes ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Notes could not be loaded.");
    }
  }, [query, onLoaded]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const add = async (event: FormEvent<HTMLFormElement>, strategy = false) => {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    let draft = { title, body };
    if (strategy) {
      const fields = new FormData(form);
      const value = (key: string) => String(fields.get(key) ?? "").trim();
      if (!value("Goal")) {
        setError("Enter a goal for this proposal.");
        return;
      }
      const lines = STRATEGY_FIELDS.filter(([key]) => value(key)).map(([key]) => `${key}: ${value(key)}`);
      draft = {
        title: `Strategy: ${value("Goal")}`,
        body: ["Status: Proposed — not approved for execution.", ...lines].join("\n"),
      };
    }
    if (!draft.title.trim() && !draft.body.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/cece/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug, ...draft }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(errorText(data.error, "The note could not be saved."));
      if (strategy) {
        form.reset();
        const details = form.closest("details");
        if (details) {
          details.open = false;
          details.querySelector("summary")?.focus();
        }
      } else {
        setTitle("");
        setBody("");
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The note could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const res = await fetch("/api/cece/notes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug, id: editing.id, title: editing.title, body: editing.body }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(errorText(data.error, "The note could not be updated."));
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The note could not be updated.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setConfirmDelete(null);
    try {
      const res = await fetch(`/api/cece/notes?${query}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(errorText(data.error, "The note could not be deleted."));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The note could not be deleted.");
    }
  };

  return (
    <>
      <p className="memory-drawer-note">
        Say &ldquo;note this down&rdquo; and {assistantName} writes it here. Only people in this workspace can see these.
      </p>

      {notes && !error && <BusinessBrief key={tenantSlug} workspace={tenantSlug} notes={notes} showEmpty={initialView === "brief"} review={id => {
        const note = notes.find(n => n.id === id);
        if (note && (!editing || editing.id === id)) {
          if (!editing) setEditing({ id, title: note.title, body: note.body });
          requestAnimationFrame(() => document.getElementById(`review-${id}`)?.focus());
        } else if (editing) {
          document.getElementById(`review-${editing.id}`)?.focus();
          setError("Save or cancel the current edit first.");
        }
      }} />}
      <details className="strategy-note" ref={strategy}>
        <summary className="drawer-test-btn">Business strategy</summary>
        <form className="drawer-group" onSubmit={(e) => void add(e, true)}>
          <p className="memory-drawer-note">Save a proposal in Notes. This does not approve, schedule or send anything.</p>
          {STRATEGY_FIELDS.map(([key, example]) => (
            <label key={key} className="drawer-label">
              {key}
              <input className="drawer-input" name={key} placeholder={example} disabled={saving}
                type={key === "Review date" ? "date" : "text"}
                pattern={["Baseline", "Target", "Latest"].includes(key) ? "-?[0-9]{1,12}([.][0-9]{1,6})?" : undefined}
                title={["Baseline", "Target", "Latest"].includes(key) ? "Number only, e.g. 45.5. Use the same units for all three values." : undefined} required={key === "Goal"}
                maxLength={key === "Goal" ? 110 : 500} />
            </label>
          ))}
          <button className="drawer-primary-btn" type="submit" disabled={saving}>Save proposal</button>
        </form>
      </details>

      <form className="drawer-group" onSubmit={(e) => void add(e)}>
        <span className="drawer-label">New note</span>
        <input
          type="text"
          className="drawer-input"
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title"
        />
        <textarea
          className="drawer-input drawer-textarea"
          value={body}
          maxLength={4000}
          rows={3}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write anything…"
        />
        <button type="submit" className="drawer-primary-btn" disabled={saving || (!title.trim() && !body.trim())}>
          {saving ? "Saving…" : "Save note"}
        </button>
      </form>

      {error ? <span role="alert" className="drawer-error">{error}</span> : null}

      <div className="drawer-group">
        <span className="drawer-label">Notes{notes ? ` (${notes.length})` : ""}</span>
        {notes === null && !error ? <p className="memory-drawer-note">Loading…</p> : null}
        {notes && notes.length === 0 ? (
          <p className="memory-drawer-note">No notes yet. Try &ldquo;Hey Cece, note this down: …&rdquo;</p>
        ) : null}
        <div className="memory-list">
          {(notes ?? []).map((note) =>
            editing?.id === note.id ? (
              <div key={note.id} className="memory-row note-row">
                <input
                  type="text"
                  className="drawer-input"
                  value={editing.title}
                  maxLength={120}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  aria-label="Note title"
                />
                <textarea
                  className="drawer-input drawer-textarea"
                  value={editing.body}
                  maxLength={4000}
                  rows={5}
                  onChange={(e) => setEditing({ ...editing, body: e.target.value })}
                  id={`review-${note.id}`}
                  aria-label="Note text"
                />
                <div className="drawer-row-actions">
                  <button type="button" className="drawer-test-btn" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                  <button type="button" className="drawer-primary-btn" disabled={saving} onClick={() => void saveEdit()}>
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <div key={note.id} className="memory-row note-row">
                <div className="memory-row-head">
                  <strong>{note.title}</strong>
                  <span className="memory-cat-tag">{note.source === "assistant" ? assistantName : "You"}</span>
                </div>
                {note.body ? <p className="memory-row-fact note-body">{note.body}</p> : null}
                <span className="note-when">{when(note.createdAt)}</span>
                <div className="note-actions">
                  <button
                    type="button"
                    className="memory-remove-btn"
                    onClick={() => setEditing({ id: note.id, title: note.title, body: note.body })}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="memory-remove-btn"
                    onClick={() => void navigator.clipboard?.writeText(note.body ? `${note.title}\n\n${note.body}` : note.title)}
                  >
                    Copy
                  </button>
                  {confirmDelete === note.id ? (
                    <button type="button" className="memory-remove-btn note-delete-confirm" onClick={() => void remove(note.id)}>
                      Delete for good?
                    </button>
                  ) : (
                    <button type="button" className="memory-remove-btn" onClick={() => setConfirmDelete(note.id)}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ),
          )}
        </div>
      </div>
    </>
  );
}
