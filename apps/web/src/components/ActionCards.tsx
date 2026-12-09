"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import type { CeceClientAction, DraftKind } from "../lib/ceceActions";
import { CheckIcon, CloseIcon } from "./icons";

/**
 * What Cece did, shown as cards either side of her: what she made for the user (drafts, written
 * answers, notes) on the right, and what she did along the way (pages read or opened, memory
 * saved, settings changed) on the left. Every action she takes gets one, so nothing happens
 * out of sight.
 */
/** Where saving a card to Google stands. */
export type GoogleSave = { state: "idle" | "saving" | "saved" | "failed"; link?: string; error?: string };

export type ActionCard = { id: string; at: number } & (
  | { kind: "draft"; draftKind: DraftKind; to?: string; subject: string; body: string; gmail?: GoogleSave }
  | {
      kind: "event";
      title: string;
      start: string;
      end: string;
      timeZone: string;
      location?: string;
      attendees?: string[];
      description?: string;
      calendar: GoogleSave;
    }
  | { kind: "tool"; tool: "calendar" | "gmail" | "other"; label: string; detail?: string; failed?: boolean }
  | { kind: "answer"; title: string; body: string }
  | { kind: "note"; title: string; body: string; saved: boolean }
  | { kind: "page"; url: string; ok: boolean; title?: string; reason?: string }
  | { kind: "opened"; label: string; url: string; blocked: boolean }
  | { kind: "activity"; label: string; detail?: string }
);

/** Cards that hold something the user will use; the rest are a log of what she did. */
export function isDeliverable(card: ActionCard): boolean {
  return card.kind === "draft" || card.kind === "answer" || card.kind === "note" || card.kind === "event";
}

/** What the cards can ask of a connected Google account; every call follows a press on a card. */
export interface GoogleCardActions {
  /** null while the connection is being checked. */
  connected: boolean | null;
  addEvent: (card: Extract<ActionCard, { kind: "event" }>) => void;
  saveDraft: (card: Extract<ActionCard, { kind: "draft" }>) => void;
  openConnections: () => void;
}

/** Activity cards fade on their own after this long; ones that need a click stay. */
export const ACTIVITY_CARD_MS = 12_000;

export function cardStays(card: ActionCard): boolean {
  if (isDeliverable(card)) return true;
  if (card.kind === "opened") return card.blocked;
  if (card.kind === "page") return true;
  if (card.kind === "tool") return Boolean(card.failed);
  return false;
}

let nextId = 0;
export function newCardId(): string {
  nextId += 1;
  return `card-${Date.now().toString(36)}-${nextId}`;
}

/** The card a server action becomes, when it is one of the actions that carry content. */
export function cardForAction(action: CeceClientAction): ActionCard | null {
  const base = { id: newCardId(), at: Date.now() };
  switch (action.type) {
    case "show_draft":
      return { ...base, kind: "draft", draftKind: action.kind ?? "email", to: action.to, subject: action.subject, body: action.body };
    case "show_answer":
      return { ...base, kind: "answer", title: action.title, body: action.body };
    case "save_note":
      return { ...base, kind: "note", title: action.title, body: action.body, saved: !action.failed && Boolean(action.noteId) };
    case "read_page":
      return { ...base, kind: "page", url: action.url, ok: action.ok, title: action.title, reason: action.reason };
    case "propose_event":
      return {
        ...base,
        kind: "event",
        title: action.title,
        start: action.start,
        end: action.end,
        timeZone: action.timeZone,
        location: action.location,
        attendees: action.attendees,
        description: action.description,
        calendar: { state: "idle" },
      };
    case "used_tool":
      return { ...base, kind: "tool", tool: action.tool, label: action.label, detail: action.detail, failed: action.failed };
    default:
      return null;
  }
}

const DRAFT_LABEL: Record<DraftKind, string> = {
  email: "Email draft",
  message: "Message draft",
  post: "Post draft",
  document: "Document",
};

function cardLabel(card: ActionCard): string {
  switch (card.kind) {
    case "draft":
      return DRAFT_LABEL[card.draftKind];
    case "answer":
      return "Written answer";
    case "note":
      return card.saved ? "Saved to Notes" : "Note not saved";
    case "page":
      return card.ok ? "Read a page" : "Couldn't read the page";
    case "opened":
      return card.blocked ? "Ready to open" : "Opened";
    case "activity":
      return "Done";
    case "event":
      return card.calendar.state === "saved" ? "Added to Google Calendar" : "Event to add";
    case "tool":
      return card.tool === "calendar" ? "Google Calendar" : card.tool === "gmail" ? "Gmail" : "Tool";
  }
}

/** "Fri 12 Dec, 3:00 to 4:00 PM" in the event's own zone; all-day events show their dates. */
export function eventWhen(card: Extract<ActionCard, { kind: "event" }>): string {
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(card.start);
  const opts: Intl.DateTimeFormatOptions = { timeZone: allDay ? "UTC" : card.timeZone };
  const start = new Date(allDay ? `${card.start}T00:00:00Z` : card.start);
  const end = new Date(allDay ? `${card.end}T00:00:00Z` : card.end);
  if (Number.isNaN(start.getTime())) return card.start;
  const day = start.toLocaleDateString("en-PH", { ...opts, weekday: "short", day: "numeric", month: "short" });
  if (allDay) return `${day}, all day`;
  const time = (d: Date) => d.toLocaleTimeString("en-PH", { ...opts, hour: "numeric", minute: "2-digit" });
  return Number.isNaN(end.getTime()) ? `${day}, ${time(start)}` : `${day}, ${time(start)} to ${time(end)}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url, "https://x.invalid").hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}

/** A card's one-line title, shown when it is folded. */
function cardTitle(card: ActionCard): string {
  switch (card.kind) {
    case "draft":
      return card.subject || card.body.split("\n")[0] || "Draft";
    case "answer":
    case "note":
      return card.title || card.body.split("\n")[0] || "Untitled";
    case "page":
      return card.title || hostOf(card.url);
    case "opened":
    case "activity":
    case "tool":
      return card.label;
    case "event":
      return `${card.title} · ${eventWhen(card)}`;
  }
}

/** The text a Copy button copies for a card. */
export function cardText(card: ActionCard): string {
  switch (card.kind) {
    case "draft":
      return card.draftKind === "email" && card.subject ? `Subject: ${card.subject}\n\n${card.body}` : card.body;
    case "answer":
    case "note":
      return card.title ? `${card.title}\n\n${card.body}` : card.body;
    case "page":
    case "opened":
      return card.url;
    case "activity":
    case "tool":
      return card.detail ? `${card.label}: ${card.detail}` : card.label;
    case "event":
      return [card.title, eventWhen(card), card.location].filter(Boolean).join("\n");
  }
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="action-card-btn"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
          },
          () => setCopied(false),
        );
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function mailtoFor(card: Extract<ActionCard, { kind: "draft" }>): string {
  return `mailto:${encodeURIComponent(card.to ?? "")}?subject=${encodeURIComponent(card.subject)}&body=${encodeURIComponent(card.body)}`;
}

/** The buttons under a card; `full` is the expanded view, which has no Expand button. */
function CardButtons({
  card,
  full,
  onExpand,
  onOpenNotes,
  google,
}: {
  card: ActionCard;
  full?: boolean;
  onExpand?: (card: ActionCard) => void;
  onOpenNotes?: () => void;
  google?: GoogleCardActions;
}) {
  const expandable = card.kind === "draft" || card.kind === "answer" || card.kind === "note";
  return (
    <div className="action-card-buttons">
      {card.kind === "event" && google ? (
        card.calendar.state === "saved" ? (
          card.calendar.link ? (
            <a className="action-card-btn action-card-btn-primary" href={card.calendar.link} target="_blank" rel="noopener noreferrer">
              Open in Calendar ↗
            </a>
          ) : null
        ) : google.connected === false ? (
          <button type="button" className="action-card-btn action-card-btn-primary" onClick={google.openConnections}>
            Connect Google to add it
          </button>
        ) : (
          <button
            type="button"
            className="action-card-btn action-card-btn-primary"
            disabled={card.calendar.state === "saving" || google.connected === null}
            onClick={() => google.addEvent(card)}
          >
            {card.calendar.state === "saving" ? "Adding…" : card.calendar.state === "failed" ? "Try again" : "Add to Google Calendar"}
          </button>
        )
      ) : null}
      {card.kind === "draft" && card.draftKind === "email" && google?.connected ? (
        card.gmail?.state === "saved" ? (
          <a className="action-card-btn" href={card.gmail.link ?? "https://mail.google.com/mail/u/0/#drafts"} target="_blank" rel="noopener noreferrer">
            Open Gmail drafts ↗
          </a>
        ) : (
          <button
            type="button"
            className="action-card-btn action-card-btn-primary"
            disabled={card.gmail?.state === "saving"}
            onClick={() => google.saveDraft(card)}
          >
            {card.gmail?.state === "saving" ? "Saving…" : card.gmail?.state === "failed" ? "Try saving again" : "Save to Gmail drafts"}
          </button>
        )
      ) : null}
      {card.kind === "draft" || card.kind === "answer" || (card.kind === "note" && card.body) ? (
        <CopyButton text={cardText(card)} />
      ) : null}
      {card.kind === "draft" && card.draftKind === "email" ? (
        <a className={`action-card-btn${google?.connected ? "" : " action-card-btn-primary"}`} href={mailtoFor(card)}>
          Open in email app
        </a>
      ) : null}
      {card.kind === "note" && card.saved && onOpenNotes ? (
        <button type="button" className="action-card-btn" onClick={onOpenNotes}>
          Open Notes
        </button>
      ) : null}
      {(card.kind === "page" || card.kind === "opened") ? (
        <a className="action-card-btn action-card-btn-primary" href={card.url} target="_blank" rel="noopener noreferrer">
          Open {hostOf(card.url)} ↗
        </a>
      ) : null}
      {expandable && !full && onExpand ? (
        <button type="button" className="action-card-btn" onClick={() => onExpand(card)}>
          Expand
        </button>
      ) : null}
    </div>
  );
}

/** One card's content, used in the columns and, with `full`, in the expanded view. */
export function ActionCardContent({
  card,
  assistantName,
  full,
  onExpand,
  onOpenNotes,
  google,
}: {
  card: ActionCard;
  assistantName: string;
  full?: boolean;
  onExpand?: (card: ActionCard) => void;
  onOpenNotes?: () => void;
  google?: GoogleCardActions;
}) {
  return (
    <>
      {card.kind === "draft" ? (
        <>
          {card.to ? (
            <dl className="action-card-facts">
              <div>
                <dt>To</dt>
                <dd>{card.to}</dd>
              </div>
            </dl>
          ) : null}
          {card.subject ? <h3 className="action-card-title">{card.subject}</h3> : null}
          <div className="action-card-body" data-full={full ? "true" : undefined}>
            {card.body}
          </div>
          <p className="action-card-hint">
            {assistantName} wrote this for you to check. Nothing has been {card.draftKind === "post" ? "posted" : "sent"}.
          </p>
        </>
      ) : card.kind === "answer" || card.kind === "note" ? (
        <>
          {card.title ? <h3 className="action-card-title">{card.title}</h3> : null}
          {card.body ? (
            <div className="action-card-body" data-full={full ? "true" : undefined}>
              {card.body}
            </div>
          ) : null}
          {card.kind === "note" && !card.saved ? (
            <p className="action-card-hint">It could not be saved. Copy it, or ask again in a moment.</p>
          ) : null}
        </>
      ) : card.kind === "page" ? (
        <>
          <h3 className="action-card-title">{card.ok ? card.title || hostOf(card.url) : hostOf(card.url)}</h3>
          <p className="action-card-hint">{card.ok ? hostOf(card.url) : card.reason}</p>
        </>
      ) : card.kind === "event" ? (
        <>
          <h3 className="action-card-title">{card.title}</h3>
          <dl className="action-card-facts">
            <div>
              <dt>When</dt>
              <dd>{eventWhen(card)}</dd>
            </div>
            {card.location ? (
              <div>
                <dt>Where</dt>
                <dd>{card.location}</dd>
              </div>
            ) : null}
            {card.attendees && card.attendees.length > 0 ? (
              <div>
                <dt>With</dt>
                <dd>{card.attendees.join(", ")}</dd>
              </div>
            ) : null}
          </dl>
          {card.description ? <div className="action-card-body">{card.description}</div> : null}
          <p className="action-card-hint">
            {card.calendar.state === "saved"
              ? "It is on your calendar."
              : card.calendar.state === "failed"
                ? card.calendar.error ?? "It could not be added."
                : `Nothing is added until you press Add.${card.attendees?.length ? " Google may email the guests." : ""}`}
          </p>
        </>
      ) : card.kind === "tool" ? (
        <>
          <h3 className="action-card-title">{card.label}</h3>
          {card.detail ? <p className="action-card-hint">{card.detail}</p> : null}
        </>
      ) : card.kind === "opened" ? (
        <>
          <h3 className="action-card-title">{card.label}</h3>
          {card.blocked ? <p className="action-card-hint">Your browser blocked the new tab. Open it here.</p> : null}
        </>
      ) : (
        <>
          <h3 className="action-card-title">{card.label}</h3>
          {card.detail ? <p className="action-card-hint">{card.detail}</p> : null}
        </>
      )}
      {card.kind === "draft" && card.gmail?.state === "failed" ? (
        <p className="action-card-hint">{card.gmail.error ?? "It could not be saved to Gmail."}</p>
      ) : null}
      <CardButtons card={card} full={full} onExpand={onExpand} onOpenNotes={onOpenNotes} google={google} />
    </>
  );
}

/** How many cards a column shows before the rest fold away. */
const VISIBLE_PER_COLUMN = 3;

/** A column of cards beside her, newest first. */
export function ActionCardColumn({
  side,
  cards,
  assistantName,
  onDismiss,
  onExpand,
  onOpenNotes,
  google,
}: {
  side: "left" | "right";
  cards: ActionCard[];
  assistantName: string;
  onDismiss: (id: string) => void;
  onExpand: (card: ActionCard) => void;
  onOpenNotes: () => void;
  google?: GoogleCardActions;
}) {
  const [showAll, setShowAll] = useState(false);
  const newestFirst = [...cards].sort((a, b) => b.at - a.at);
  const shown = showAll ? newestFirst : newestFirst.slice(0, VISIBLE_PER_COLUMN);
  const hidden = newestFirst.length - shown.length;
  // One card is open at a time, so the column fits the screen: the newest, until another is picked.
  // The others fold to their title, like a stack.
  const newestId = newestFirst[0]?.id ?? null;
  const [openId, setOpenId] = useState<string | null>(newestId);
  useEffect(() => setOpenId(newestId), [newestId]);
  const openCard = shown.some((c) => c.id === openId) ? openId : newestId;
  return (
    <div className={`action-cards action-cards-${side}`} aria-label={side === "right" ? "What Cece made" : "What Cece did"}>
      <AnimatePresence initial={false} mode="popLayout">
        {shown.map((card) => {
          const folded = card.id !== openCard && isDeliverable(card);
          return (
          <motion.article
            key={card.id}
            layout
            className="action-card"
            data-kind={card.kind}
            data-folded={folded ? "true" : undefined}
            data-ok={
              card.kind === "page"
                ? String(card.ok)
                : card.kind === "note"
                  ? String(card.saved)
                  : card.kind === "tool" && card.failed
                    ? "false"
                    : undefined
            }
            initial={{ opacity: 0, x: side === "right" ? 24 : -24, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: side === "right" ? 16 : -16, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 320, damping: 30 }}
          >
            <header className="action-card-head">
              <span className="action-card-label">
                {card.kind === "note" && card.saved ? <CheckIcon size={12} /> : null}
                {cardLabel(card)}
              </span>
              <button
                type="button"
                className="action-card-close"
                aria-label="Dismiss card"
                onClick={() => onDismiss(card.id)}
              >
                <CloseIcon size={12} />
              </button>
            </header>
            {folded ? (
              <button type="button" className="action-card-unfold" onClick={() => setOpenId(card.id)}>
                {cardTitle(card)}
              </button>
            ) : (
              <ActionCardContent card={card} assistantName={assistantName} onExpand={onExpand} onOpenNotes={onOpenNotes} google={google} />
            )}
          </motion.article>
          );
        })}
      </AnimatePresence>
      {hidden > 0 || showAll ? (
        <button type="button" className="action-cards-more" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer" : `${hidden} earlier`}
        </button>
      ) : null}
    </div>
  );
}
