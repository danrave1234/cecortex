export const businessCommands = [
  { name: "today", label: "Daily briefing: follow-ups, deadlines and collections" },
  { name: "boards", label: "Open workspace boards" },
  { name: "calendar", label: "View task deadlines" },
  { name: "tasks", label: "Scheduled reviews" },
  { name: "reports", label: "Read a report" },
  { name: "brief", label: "Show my business briefing" },
  { name: "leads", label: "Leads & follow-ups" },
  { name: "strategy", label: "Start a new strategy" },
  { name: "connections", label: "Open connections" },
] as const;

type Destination = typeof businessCommands[number]["name"];

/** Only full requests navigate. A slash always opts out of chat. */
export function businessCommand(input: string): Destination | "help" | "unknown" | null {
  const text = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (text.startsWith("/")) {
    if (text === "/collections") return "today";
    if (text === "/" || text === "/help") return "help";
    return businessCommands.find(({ name }) => text === "/" + name)?.name ?? "unknown";
  }
  const phrase = text.replace(/[.!?]+$/, "").trim();
  if (/^(?:(?:show|open|view) (?:me )?(?:(?:my|the) )?)?(?:daily briefing|payment schedule)$/.test(phrase)
    || /^(?:what payments are overdue|how much is due today|what payments are due today|magkano (?:ang )?sisingilin ko ngayon|sino ang may bayad na due ngayon)$/.test(phrase)) return "today";
  if (/^(?:what should i do today|what needs my attention|show my priorities|ano ang gagawin ko ngayon|ano ang dapat kong gawin ngayon|open today)$/.test(phrase)) return "today";
  if (/^(?:show|open|view) (?:me )?(?:(?:my|the) )?(?:business )?briefing$/.test(phrase)
    || /^ano ang kailangan kong i[- ]?review$/.test(phrase)
    || phrase === "what do i need to review") return "brief";
  if (/^(?:start|create) (?:a )?new strategy$/.test(phrase)) return "strategy";
  if (/^(?:open|show) (?:my )?connections$/.test(phrase)) return "connections";
  if (/^(?:(?:show|open|view) (?:my )?(?:leads|pipeline|follow-ups)|who needs a follow-up today|sino ang kailangan kong i-follow up)$/.test(phrase)) return "leads";
  return null;
}
