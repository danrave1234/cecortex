import { createAdminClient } from "./supabase/server";

/** What Cece may do without the person pressing a button first. All off by default. */
export interface AutoActions {
  sendEmail: boolean;
  addEvent: boolean;
  saveDraft: boolean;
}

export const NO_AUTO_ACTIONS: AutoActions = { sendEmail: false, addEvent: false, saveDraft: false };

/** Seconds an automatic action waits, with Undo on its card, before it runs. */
export const AUTO_ACTION_DELAY_SECONDS = 10;

/** Emails Cece may send on her own in one day, per person. */
export const AUTO_SEND_DAILY_LIMIT = 25;

export function normalizeAutoActions(raw: unknown): AutoActions {
  const value = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    sendEmail: value.sendEmail === true,
    addEvent: value.addEvent === true,
    saveDraft: value.saveDraft === true,
  };
}

export async function readAutoActions(userId: string): Promise<AutoActions> {
  const client = createAdminClient();
  if (!client) return NO_AUTO_ACTIONS;
  const { data, error } = await client.from("profiles").select("auto_actions").eq("id", userId).maybeSingle();
  // Fails closed: if the choice cannot be read, she asks.
  if (error) return NO_AUTO_ACTIONS;
  return normalizeAutoActions(data?.auto_actions);
}

export async function saveAutoActions(userId: string, next: AutoActions): Promise<AutoActions> {
  const client = createAdminClient();
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed to save settings.");
  const clean = normalizeAutoActions(next);
  const { error } = await client.from("profiles").update({ auto_actions: clean }).eq("id", userId);
  if (error) throw new Error("Could not save the setting.");
  return clean;
}

/**
 * True when an email address came from the person, not from something Cece read: it is in
 * their own message, their saved notes, or their client memory. Only then may she send to it
 * without asking.
 */
export function isTrustedRecipient(address: string, trustedText: readonly string[]): boolean {
  const needle = address.trim().toLowerCase();
  if (!needle) return false;
  return trustedText.some((text) => text.toLowerCase().includes(needle));
}
