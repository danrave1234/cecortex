import { localDay } from "./localTime";
import { validDay } from "./reports";

export const stages = ["To do", "Doing", "Done"] as const;
export const priorities = ["Low", "Normal", "High"] as const;
export type Provider = "google" | "outlook";
export type Fields = { title: string; due: string; zone: string };
export type Card = {
  board: string;
  owner: string;
  priority: (typeof priorities)[number];
  status: (typeof stages)[number];
  due: string;
  zone: string;
};
export type Item = Card & {
  reminder?: string;
  id: string;
  version: number;
  title: string;
  confirmed?: Partial<Record<Provider, string>>;
};
export const blank: Card = { board: "Inbox", owner: "", priority: "Normal", status: "To do", due: "", zone: "UTC" };

export function clean(value: string, max = 90) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value))
    throw Error("Invalid text");
  return value.trim();
}
export function parseCard(c: Card): Card {
  if (!stages.includes(c.status) || !priorities.includes(c.priority) || (c.due !== "" && !validDay(c.due)))
    throw Error("Check board details.");
  const zone = clean(c.zone, 70);
  new Intl.DateTimeFormat("en", { timeZone: zone });
  return {
    board: clean(c.board, 48),
    owner: c.owner === "" ? "" : clean(c.owner, 60),
    status: c.status,
    priority: c.priority,
    due: c.due,
    zone,
  };
}
export function deadline(c: Card, today?: string) {
  const day = today ?? localDay(c.zone);
  return c.status === "Done"
    ? "Done"
    : !c.due
      ? "Unscheduled"
      : c.due < day
        ? "Overdue"
        : c.due === day
          ? "Today"
          : "Upcoming";
}
export const boardQuestion =
  /^(?:(?:show|list|read)(?: me)?(?: my| the)? (?:board tasks|tasks|boards|deadlines)|what(?:'s| is) (?:due|overdue|on my boards?)(?: today)?|what tasks are (?:overdue|due today|upcoming)|who owns .+?|(?:show|list) tasks (?:on|for) .+?)\??$/i;
export function boardAnswer(message: string, items: Item[], today?: string) {
  const term = message.match(/^(?:who owns|(?:show|list) tasks (?:on|for)) (.+?)\??$/i)?.[1]?.toLowerCase();
  const filter = /overdue/i.test(message)
    ? "Overdue"
    : /today/i.test(message)
      ? "Today"
      : /upcoming/i.test(message)
        ? "Upcoming"
        : "";
  const rows = items
    .filter((c) =>
      term
        ? [c.title, c.board, c.owner].some((s) => s.toLowerCase().includes(term))
        : filter
          ? deadline(c, today) === filter
          : c.status !== "Done",
    )
    .sort((a, b) => (a.due || "z").localeCompare(b.due || "z"));
  if (!rows.length) return "No matching tasks on your boards.";
  return (
    rows.length +
    " matching. " +
    rows
      .slice(0, 5)
      .map((c) => [c.title, c.board, c.status, c.owner || "Unassigned", c.priority, c.due || "Unscheduled"].join(" · "))
      .join(". ") +
    (rows.length > 5 ? ". Open /boards for the rest." : "")
  );
}
