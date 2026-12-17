export const noticeTitles = {
  task: "Scheduled review ready",
  taskFailed: "Scheduled review needs attention",
  followup: "Lead follow-ups due",
  appointment_change: "Appointment change",
  high_intent_inquiry: "New sales inquiry",
  general_inquiry: "New inquiry",
  time_sensitive_issue: "Time-sensitive issue",
  event: "Workspace activity",
  overdue: "Strategy review overdue",
  today: "Strategy review due today",
  low: "Credits running low",
  empty: "Out of credits",
} as const;

export type OwnerNotice = {
  id: string;
  kind: keyof typeof noticeTitles;
  at?: string;
  urgency?: "important" | "urgent";
};

export type NoticeFeed = {scope: string; items: OwnerNotice[]; partial: boolean};
