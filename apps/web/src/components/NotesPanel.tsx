"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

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
  tenantSlug,
  assistantName,
  refreshKey,
  onCountChange,
}: {
  tenantSlug: string;
  assistantName: string;
  /** Changes when Cece saves a note, so the list re-reads. */
  refreshKey: number;
  onCountChange?: (count: number) => void;
}) {
  const [notes, setNotes] = useState<Note[] | null>(null);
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
      onCountChange?.((data.notes ?? []).length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Notes could not be loaded.");
    }
  }, [query, onCountChange]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() && !body.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/cece/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: tenantSlug, title, body }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(errorText(data.error, "The note could not be saved."));
      setTitle("");
      setBody("");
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

      {error ? <span className="drawer-error">{error}</span> : null}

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
