import { clampText, isUuid, redactSensitive } from "@cecortex/domain";
import { createAdminClient } from "./supabase/server";

/** A note the user keeps in the app: written by Cece when asked, or typed by the user. */
export interface WorkspaceNote {
  id: string;
  title: string;
  body: string;
  source: "assistant" | "user";
  createdAt: string;
  updatedAt: string;
}

/** Matching the database's checks. */
export const NOTE_LIMITS = { titleChars: 120, bodyChars: 4000, perWorkspace: 500 } as const;

export const SPEND_RECORD = "__cece_private_spend_v1__";
export const LEAD_RECORD = "__cece_private_lead_v1__";
export function notesClient(tenantId: string) {
  // Anything but a checked workspace id is refused, so one workspace can never read another's notes.
  if (!isUuid(tenantId)) throw new Error("Notes were requested without a valid workspace.");
  const admin = createAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed to keep a workspace's notes.");
  return admin;
}

interface NoteRow {
  id: string;
  title: string;
  body: string;
  source: string;
  created_at: string;
  updated_at: string;
}

function fromRow(row: NoteRow): WorkspaceNote {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    source: row.source === "user" ? "user" : "assistant",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Cleans a title and body the same way whoever wrote them: capped, and with private details removed. */
export function cleanNote(title: unknown, body: unknown): { title: string; body: string } | null {
  const cleanBody = redactSensitive(clampText(body, NOTE_LIMITS.bodyChars)).redacted.trim();
  let cleanTitle = redactSensitive(clampText(title, NOTE_LIMITS.titleChars)).redacted.trim();
  // A note asked for without a title is named after its first words.
  if (!cleanTitle && cleanBody) cleanTitle = clampText(cleanBody.split(/\n/)[0], 60).trim();
  if (!cleanTitle || cleanTitle === LEAD_RECORD || cleanTitle === SPEND_RECORD) return null;
  return { title: cleanTitle, body: cleanBody };
}

const COLUMNS = "id, title, body, source, created_at, updated_at";

/** Newest first. */
export async function listNotes(tenantId: string, limit = 100): Promise<WorkspaceNote[]> {
  const { data, error } = await notesClient(tenantId)
    .from("workspace_notes")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .neq("title", LEAD_RECORD)
    .neq("title", SPEND_RECORD)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Could not read notes: ${error.message}`);
  return ((data ?? []) as NoteRow[]).map(fromRow);
}

export async function createNote(input: {
  tenantId: string;
  userId: string | null;
  title: unknown;
  body: unknown;
  source: "assistant" | "user";
}): Promise<WorkspaceNote | null> {
  const note = cleanNote(input.title, input.body);
  if (!note) return null;
  const client = notesClient(input.tenantId);
  const { count } = await client
    .from("workspace_notes")
    .select("id", { count: "exact", head: true })
    .neq("title", LEAD_RECORD)
    .neq("title", SPEND_RECORD)
    .eq("tenant_id", input.tenantId);
  if ((count ?? 0) >= NOTE_LIMITS.perWorkspace) throw new Error("notes_full");
  const { data, error } = await client
    .from("workspace_notes")
    .insert({ tenant_id: input.tenantId, created_by: input.userId, title: note.title, body: note.body, source: input.source })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(`Could not save the note: ${error.message}`);
  return fromRow(data as NoteRow);
}

export async function updateNote(tenantId: string, id: string, title: unknown, body: unknown): Promise<WorkspaceNote | null> {
  const note = cleanNote(title, body);
  if (!note) return null;
  const { data, error } = await notesClient(tenantId)
    .from("workspace_notes")
    .update({ title: note.title, body: note.body })
    .eq("tenant_id", tenantId)
    .neq("title", LEAD_RECORD)
    .neq("title", SPEND_RECORD)
    .eq("id", id)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw new Error(`Could not update the note: ${error.message}`);
  return data ? fromRow(data as NoteRow) : null;
}

export async function deleteNote(tenantId: string, id: string): Promise<boolean> {
  const { data, error } = await notesClient(tenantId)
    .from("workspace_notes")
    .delete()
    .eq("tenant_id", tenantId)
    .neq("title", LEAD_RECORD)
    .neq("title", SPEND_RECORD)
    .eq("id", id)
    .select("id");
  if (error) throw new Error(`Could not delete the note: ${error.message}`);
  return (data ?? []).length > 0;
}
