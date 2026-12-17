export type StudioLens =
  | "none"
  | "today"
  | "boards"
  | "calendar"
  | "leads"
  | "tasks"
  | "reports"
  | "notes"
  | "brief"
  | "strategy"
  | "memory"
  | "connections"
  | "voice"
  | "settings"
  | "microphone"
  | "profile"
  | "accountSettings"
  | "usage"
  | "notifications"
  | "card"
  | "help"
  | "unknown";

export type LensGroup = "focus" | "operations" | "knowledge" | "studio";

export interface LensTab {
  lens: Exclude<StudioLens, "none" | "card" | "help" | "unknown" | "notifications">;
  label: string;
}

export interface LensMeta {
  title: string;
  accent: string;
  subtitle: string;
  group: LensGroup;
}

export interface CopilotPrompt {
  label: string;
  prompt: string;
}

export interface SlashCommandItem {
  command: string;
  lens: Exclude<StudioLens, "card" | "unknown">;
  label: string;
  group: LensGroup;
}

export function groupTabsFor(group: LensGroup, opts: { leadsReady?: boolean; hasCredits?: boolean } = {}): LensTab[] {
  if (group === "operations") {
    const tabs: LensTab[] = [
      { lens: "today", label: "Today" },
      { lens: "boards", label: "Boards" },
      { lens: "calendar", label: "Calendar" },
    ];
    if (opts.leadsReady) {
      tabs.push({ lens: "leads", label: "Leads" });
    }
    tabs.push({ lens: "tasks", label: "Automation" }, { lens: "reports", label: "Reports" });
    return tabs;
  }

  if (group === "knowledge") {
    return [
      { lens: "notes", label: "Notes" },
      { lens: "brief", label: "Briefing" },
      { lens: "strategy", label: "Strategy" },
      { lens: "memory", label: "Client Memory" },
    ];
  }

  if (group === "studio") {
    const tabs: LensTab[] = [
      { lens: "settings", label: "Appearance" },
      { lens: "voice", label: "Voice & language" },
      { lens: "microphone", label: "Microphone" },
      { lens: "profile", label: "Business profile" },
      { lens: "connections", label: "Connections" },
    ];
    if (opts.hasCredits) {
      tabs.push({ lens: "usage", label: "Credits & usage" });
    }
    tabs.push({ lens: "accountSettings", label: "Account & app" });
    return tabs;
  }

  return [];
}

export function lensMeta(
  lens: StudioLens,
  opts: { assistantName?: string; cardKind?: string; canChangeModel?: boolean } = {},
): LensMeta {
  const name = opts.assistantName || "Cece";
  switch (lens) {
    case "today":
      return {
        title: "Today’s",
        accent: "briefing",
        subtitle: "Follow-ups, deadlines, and payment schedules at a glance.",
        group: "operations",
      };
    case "boards":
      return {
        title: "Workspace",
        accent: "boards",
        subtitle: "Commitments, owners, and due dates synced beside your assistant.",
        group: "operations",
      };
    case "calendar":
      return {
        title: "Deadline",
        accent: "calendar",
        subtitle: "Monthly schedule of upcoming tasks and commitments.",
        group: "operations",
      };
    case "leads":
      return {
        title: "Leads &",
        accent: "follow-ups",
        subtitle: "Open inquiries, campaign outcomes, and recorded sales.",
        group: "operations",
      };
    case "tasks":
      return {
        title: "Scheduled",
        accent: "reviews",
        subtitle: "Recurring checks and collection reminders.",
        group: "operations",
      };
    case "reports":
      return {
        title: "Report",
        accent: "reader",
        subtitle: "Analyse spreadsheets and documents privately in your browser.",
        group: "operations",
      };
    case "notes":
      return {
        title: "Workspace",
        accent: "notes",
        subtitle: `What ${name} wrote down for you, alongside your own notes.`,
        group: "knowledge",
      };
    case "brief":
      return {
        title: "Business",
        accent: "briefing",
        subtitle: "Due reviews and active business notes.",
        group: "knowledge",
      };
    case "strategy":
      return {
        title: "Strategy",
        accent: "proposals",
        subtitle: "Structured goals, metrics, and experiments for review.",
        group: "knowledge",
      };
    case "memory":
      return {
        title: "Client",
        accent: "memory",
        subtitle: `Durable client facts ${name} remembers across conversations.`,
        group: "knowledge",
      };
    case "voice":
      return {
        title: "Voice &",
        accent: "language",
        subtitle: "Voice, language and listening preferences.",
        group: "studio",
      };
    case "settings":
      return { title: "Appearance", accent: "", subtitle: `Choose your theme and ${name}’s look.`, group: "studio" };
    case "microphone":
      return {
        title: "Microphone",
        accent: "",
        subtitle: "Input, conversation mode and wake phrase.",
        group: "studio",
      };
    case "profile":
      return {
        title: "Business",
        accent: "profile",
        subtitle: `What ${name} should know about this workspace.`,
        group: "studio",
      };
    case "accountSettings":
      return { title: "Account &", accent: "app", subtitle: "Profile, app and sign out.", group: "studio" };
    case "connections":
      return {
        title: "Connected",
        accent: "accounts",
        subtitle: "Google Calendar, Gmail, and Facebook Page integrations.",
        group: "studio",
      };
    case "usage":
      return {
        title: "Credits &",
        accent: "usage",
        subtitle: "Prepaid balance, credit saver, and recent activity.",
        group: "studio",
      };
    case "notifications":
      return {
        title: "Workspace",
        accent: "notices",
        subtitle: "Alerts and reminders awaiting your attention.",
        group: "operations",
      };
    case "card": {
      const accent = opts.cardKind === "draft" ? "draft" : opts.cardKind === "note" ? "note" : "answer";
      return {
        title: `${name}’s`,
        accent,
        subtitle: "Full view of what she prepared for you.",
        group: "focus",
      };
    }
    case "help":
    case "unknown":
      return {
        title: "Workspace",
        accent: "commands",
        subtitle: "Instant local navigation that uses zero credits.",
        group: "focus",
      };
    default:
      return {
        title: name,
        accent: "stage",
        subtitle: "Center-stage voice presence.",
        group: "focus",
      };
  }
}

export function copilotPromptsForLens(lens: StudioLens): CopilotPrompt[] {
  switch (lens) {
    case "today":
      return [
        { label: "Brief me out loud", prompt: "Walk me through what needs my attention first today." },
        { label: "Plan follow-ups", prompt: "Help me prioritize my overdue follow-ups and deadlines today." },
      ];
    case "boards":
    case "calendar":
      return [
        { label: "Flag overdue items", prompt: "Summarize my upcoming deadlines and flag anything overdue." },
        { label: "Prioritize tasks", prompt: "Help me decide which three tasks to finish first." },
      ];
    case "leads":
      return [
        { label: "Draft follow-up", prompt: "Help me write a warm, concise follow-up message for an open inquiry." },
        { label: "Compare approaches", prompt: "Suggest how to improve our follow-up response rate." },
      ];
    case "notes":
    case "brief":
    case "strategy":
      return [
        { label: "Summarize notes", prompt: "Read through my recent notes and summarize the key action items." },
        { label: "Turn into plan", prompt: "Turn my latest note into three clear next steps." },
      ];
    case "memory":
      return [
        {
          label: "Recall key clients",
          prompt: "What are the most important client preferences you remember right now?",
        },
      ];
    case "connections":
      return [
        { label: "Check today’s calendar", prompt: "What is on my Google Calendar today?" },
        { label: "Check recent emails", prompt: "Check my recent important emails and summarize them." },
      ];
    case "reports":
    case "tasks":
      return [
        {
          label: "Collections reminder",
          prompt: "Draft a polite payment reminder message I can review before sending.",
        },
      ];
    default:
      return [];
  }
}

const ALL_SLASH_COMMANDS: readonly SlashCommandItem[] = [
  { command: "/stage", lens: "none", label: "Return Cece to full center stage", group: "focus" },
  {
    command: "/today",
    lens: "today",
    label: "Daily briefing: follow-ups, deadlines and collections",
    group: "operations",
  },
  { command: "/boards", lens: "boards", label: "Workspace task boards", group: "operations" },
  { command: "/calendar", lens: "calendar", label: "Task deadlines calendar", group: "operations" },
  { command: "/leads", lens: "leads", label: "Leads & follow-ups pipeline", group: "operations" },
  { command: "/tasks", lens: "tasks", label: "Scheduled reviews", group: "operations" },
  { command: "/reports", lens: "reports", label: "Read a spreadsheet or report", group: "operations" },
  { command: "/notes", lens: "notes", label: "Workspace notes", group: "knowledge" },
  { command: "/brief", lens: "brief", label: "Business briefing & due reviews", group: "knowledge" },
  { command: "/strategy", lens: "strategy", label: "Start a new strategy proposal", group: "knowledge" },
  { command: "/memory", lens: "memory", label: "Client memory & saved preferences", group: "knowledge" },
  { command: "/connections", lens: "connections", label: "Google & Facebook connections", group: "studio" },
  { command: "/voice", lens: "voice", label: "Voice, language, listening & AI", group: "studio" },
  { command: "/settings", lens: "settings", label: "Appearance, theme & preferences", group: "studio" },
  { command: "/microphone", lens: "microphone", label: "Microphone, mode & wake phrase", group: "studio" },
  { command: "/profile", lens: "profile", label: "Business profile", group: "studio" },
  { command: "/usage", lens: "usage", label: "Credits & usage history", group: "studio" },
];

export function filterSlashCommands(
  input: string,
  opts: { leadsReady?: boolean; hasCredits?: boolean } = {},
): SlashCommandItem[] {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed.startsWith("/")) return [];
  const query = trimmed.slice(1);
  return ALL_SLASH_COMMANDS.filter((item) => {
    if (item.lens === "leads" && opts.leadsReady === false) return false;
    if (item.lens === "usage" && opts.hasCredits === false) return false;
    if (!query) return true;
    return item.command.slice(1).includes(query) || item.label.toLowerCase().includes(query);
  });
}

export function matchExactStudioSlash(
  input: string,
  opts: { leadsReady?: boolean; hasCredits?: boolean } = {},
): Exclude<StudioLens, "card" | "unknown"> | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed.startsWith("/")) return null;
  const hit = ALL_SLASH_COMMANDS.find((item) => {
    if (item.lens === "leads" && opts.leadsReady === false) return false;
    if (item.lens === "usage" && opts.hasCredits === false) return false;
    return item.command === trimmed;
  });
  return hit ? hit.lens : null;
}
