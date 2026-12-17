import type { ActionCard } from "../components/ActionCards";
import { GOOGLE_APPROVAL_UNAVAILABLE } from "./ceceActions";

export type GoogleCard = Extract<ActionCard, { kind: "draft" | "send" | "event" }>;
export type GoogleSave = { state: "idle" | "saving" | "saved" | "failed" | "check"; link?: string; error?: string };
type Mode = "manual" | "automatic" | "check" | "cancel_auto";

const failures: Record<string, string> = {
  google_account_changed: "The linked Google account changed. Ask Cece for a new card.",
  google_missing_scope: "Reconnect Google to grant this permission, then ask for a new card.",
  google_expired: "Reconnect Google and ask for a new card.",
  google_not_connected: "Connect Google and ask for a new card.",
  invalid_event: "Check the event dates, time zone and guests. Ask Cece for a new event.",
  invalid_email: "Check the address and message. Ask Cece for a new email.",
  expired_approval: "This card expired. Ask Cece for a new one.",
  send_limit: "Today’s email limit has been reached.",
  failed: "Google couldn’t complete this action. Check Connections and ask for a new card.",
  invalid_approval: "This card no longer matches your workspace or account. Ask Cece for a new one.",
};

export async function submitGoogleCard(
  card: GoogleCard, tenantId: string, mode: Mode,
): Promise<GoogleSave> {
  if (!card.approval) return { state: "failed", error: failures.invalid_approval };
  // Older servers execute any flat proposal, even on Undo or a receipt check.
  // Keep every write field nested so those servers reject the whole request.
  const proposal = card.kind === "event" ? {
    title: card.title, start: card.start, end: card.end, timeZone: card.timeZone,
    location: card.location, description: card.description, attendees: card.attendees,
  } : { to: card.to, subject: card.subject, body: card.body };
  const provider = card.kind === "event" ? "Calendar" : "Gmail";
  const unknown = "No confirmation yet. Check the status before trying anything else.";
  try {
    const response = await fetch("/api/connections/google/" + card.kind, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId, approvalId: card.approval.id, account: card.approval.account, mode, proposal,
      }),
    });
    const data = await response.json();
    if (mode === "cancel_auto" && response.ok && data.cancelled) return { state: "idle" };
    const receipt = data[card.kind === "send" ? "sent" : card.kind];
    if (response.ok && typeof receipt?.id === "string" && receipt.id.trim()) {
      return { state: "saved", link: receipt.link ?? undefined };
    }
    const code = data.error;
    if (code === "approval_unavailable" && (mode === "manual" || mode === "automatic")) {
      return { state: "failed", error: GOOGLE_APPROVAL_UNAVAILABLE };
    }
    if (code === "pending" || code === "needs_review") {
      return { state: "idle", error: "Still waiting for your review." };
    }
    if (code === "unconfirmed") {
      return { state: "failed", error: "Check " + provider + " before repeating this action. Cece didn’t receive a confirmation." };
    }
    if (code === "processing") return { state: "check", error: provider + " hasn’t confirmed yet. Check again in a moment." };
    if (Object.hasOwn(failures, code)) return { state: "failed", error: failures[code] };
    return { state: "check", error: unknown };
  } catch {
    // A lost response must lead to a read-only receipt check, never another write.
    return { state: "check", error: unknown };
  }
}
