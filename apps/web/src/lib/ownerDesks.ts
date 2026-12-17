/**
 * The owner's working records: leads, boards, deadlines, scheduled reviews and the daily
 * briefing. One list of the desks and one check for who may use them, so the routes, the chat
 * and the business numbers open and close together.
 */

/** The desks only the owner may open. Their routes refuse anyone else. */
export const OWNER_DESKS = ["today", "leads", "boards", "calendar", "tasks"] as const;

/** True for the owner with memory management: the one person whose records the desks hold. */
export function ownsDesks(workspace: { role: string; memoryAccess: string }): boolean {
  return workspace.role === "owner" && workspace.memoryAccess === "manage";
}
