import type { CeceClientAction } from "../ceceActions";
import { changeTask } from "../reviewStore";
import type { Schedule } from "../reviewTasks";

/**
 * Reminders and recurring reviews set by asking Cece ("remind me every Monday at nine").
 *
 * They are the same scheduled reviews the Automation desk creates, so they are listed, paused
 * and cancelled there. A review only puts a notice in the app when it is due; it sends nothing
 * to anyone, which is why it needs no approval card.
 */

const REPEATS = ["once", "daily", "weekly", "monthly"] as const;
const TITLE_CHARS = 90;

export interface ScheduleRequest {
  title: string;
  /** The user's local date and time, YYYY-MM-DDTHH:MM. */
  start: string;
  repeat: Schedule["repeat"];
  /** A briefing reads the workspace's leads when it runs. */
  briefing: boolean;
}

/** The request the model made, or null when a field is missing or malformed. */
export function parseScheduleRequest(raw: unknown): ScheduleRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const item = raw as Record<string, unknown>;
  const title =
    typeof item.taskTitle === "string" ? item.taskTitle.replace(/\s+/g, " ").trim().slice(0, TITLE_CHARS) : "";
  // A model often adds seconds or an offset; the scheduler stores the local minute only.
  const start =
    typeof item.taskStart === "string" ? /^\d{4}-\d\d-\d\dT\d\d:\d\d/.exec(item.taskStart.trim())?.[0] : undefined;
  const repeat = REPEATS.find((value) => value === item.taskRepeat);
  if (!title || !start || !repeat) return null;
  return { title, start, repeat, briefing: item.taskBriefing === true };
}

const REPEAT_LABEL: Record<Schedule["repeat"], string> = {
  once: "Once",
  daily: "Every day",
  weekly: "Every week",
  monthly: "Every month",
};

/** "Every week · Mon 21 Dec, 09:00" */
export function scheduleLabel(request: ScheduleRequest): string {
  const at = new Date(`${request.start}:00Z`);
  const day = Number.isNaN(at.getTime())
    ? request.start
    : at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return `${REPEAT_LABEL[request.repeat]} · ${day}, ${request.start.slice(11, 16)}`;
}

export interface ScheduleOutcome {
  ok: boolean;
  /** The card that shows the user what was scheduled, or that it was not. */
  card: CeceClientAction;
  /** What she says instead of her own reply when it was not scheduled. */
  spokenReply?: string;
}

export function scheduleRefused(reason: string, spokenReply: string): ScheduleOutcome {
  return {
    ok: false,
    card: { type: "used_tool", tool: "other", label: "Not scheduled", detail: reason, failed: true },
    spokenReply,
  };
}

/** Creates the review for a workspace `resolveWorkspace` has checked and whose owner asked for it. */
export async function scheduleReview(
  tenantId: string,
  request: ScheduleRequest,
  timeZone: string,
  now = Date.now(),
): Promise<ScheduleOutcome> {
  const schedule: Schedule = { title: request.title, start: request.start, zone: timeZone, repeat: request.repeat };
  if (request.briefing) schedule.briefing = true;
  try {
    const saved = await changeTask(tenantId, { action: "create", schedule, approve: request.briefing }, now);
    if (saved) {
      return {
        ok: true,
        card: {
          type: "used_tool",
          tool: "other",
          label: request.briefing ? "Scheduled a briefing" : "Scheduled a review",
          detail: `${request.title} · ${scheduleLabel(request)}`,
        },
      };
    }
  } catch (error) {
    // "Choose a future time." and "Check task details." are the scheduler's own, safe to show.
    const reason =
      error instanceof Error && /^(?:Choose a future time|Check task details)/.test(error.message)
        ? error.message
        : "Scheduled reviews are unavailable right now.";
    return scheduleRefused(
      reason,
      reason.startsWith("Choose")
        ? "That time has passed. Give me a later one."
        : "I couldn't schedule that. Scheduled reviews are unavailable right now.",
    );
  }
  return scheduleRefused(
    "Check the details, or the limit of 100 scheduled items.",
    "I couldn't schedule that. Check the details in scheduled reviews.",
  );
}
