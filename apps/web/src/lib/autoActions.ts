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

export async function readAutoActions(userId: string, strict = false): Promise<AutoActions> {
  try {
    const client = createAdminClient();
    if (!client) throw new Error("Settings unavailable");
    const { data, error } = await client.from("profiles").select("auto_actions").eq("id", userId).maybeSingle();
    if (error || !data) throw new Error("Settings unavailable");
    return normalizeAutoActions(data.auto_actions);
  } catch {
    // Chat must ask on failure. Settings must not display that fallback as a saved choice.
    if (strict) throw new Error("Settings unavailable");
    return NO_AUTO_ACTIONS;
  }
}

export async function saveAutoActions(userId: string, next: AutoActions): Promise<AutoActions> {
  const client = createAdminClient();
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed to save settings.");
  const clean = normalizeAutoActions(next);
  const { data, error } = await client
    .from("profiles")
    .update({ auto_actions: clean })
    .eq("id", userId)
    .select("auto_actions")
    .single();
  if (error || !data?.auto_actions) throw new Error("Could not save the setting.");
  return normalizeAutoActions(data.auto_actions);
}

/**
 * True when an email address came from the person, not from something Cece read: it is in
 * their own message, their saved notes, or their client memory. Only then may she send to it
 * without asking.
 */
export function isTrustedRecipient(address: string, trustedText: readonly string[]): boolean {
  const needle = address.trim().toLowerCase();
  // Only whole addresses count. A suffix of another mailbox or a prefix
  // of a longer domain must never qualify for automatic sending.
  if (!needle.includes("@")) return false;
  return trustedText.some((text) =>
    text
      .toLowerCase()
      .split(/[\s,;<>()"\[\]]+/u)
      .some((word) => word.replace(/[.!?]+$/, "") === needle),
  );
}
