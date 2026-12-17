"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { GOOGLE_APPROVAL_UNAVAILABLE, type CeceClientAction, type DraftKind, type GoogleApproval } from "../lib/ceceActions";
import type { GoogleCard, GoogleSave } from "../lib/googleCard";
import { CheckIcon, CloseIcon } from "./icons";

/**
 * What Cece did, shown as cards either side of her: what she made for the user (drafts, written
 * answers, notes) on the right, and what she did along the way (pages read or opened, memory
 * saved, settings changed) on the left. Every action she takes gets one, so nothing happens
 * out of sight.
 */
export type ActionCard = { id: string; at: number; approval?: GoogleApproval } & (
  | { kind: "draft"; draftKind: DraftKind; to?: string; subject: string; body: string; gmail?: GoogleSave }
  | {
      /** An email to send from Gmail; `countdownUntil` is set while it counts down to sending on its own. */
      kind: "send";
      to: string;
      subject: string;
      body: string;
      countdownUntil?: number;
      gmail: GoogleSave;
    }
  | {
      kind: "event";
      title: string;
      start: string;
      end: string;
      timeZone: string;
      location?: string;
      attendees?: string[];
      description?: string;
      countdownUntil?: number;
      calendar: GoogleSave;
    }
  | { kind: "tool"; tool: "calendar" | "gmail" | "facebook" | "other"; label: string; detail?: string; failed?: boolean }
  | { kind: "answer"; title: string; body: string }
  | { kind: "note"; title: string; body: string; saved: boolean }
  | { kind: "page"; url: string; ok: boolean; title?: string; reason?: string }
  | { kind: "opened"; label: string; url: string; blocked: boolean }
  | { kind: "activity"; label: string; detail?: string }
);

/** Cards that hold something the user will use; the rest are a log of what she did. */
export function isDeliverable(card: ActionCard): boolean {
  return card.kind === "draft" || card.kind === "answer" || card.kind === "note" || card.kind === "event" || card.kind === "send";
}

/** What the cards can ask of a connected Google account: on a press, or when a countdown the person allowed ends. */
export interface GoogleCardActions {
  /** null while the connection is being checked. */
  connected: boolean | null;
  submit: (card: GoogleCard, mode: "manual" | "automatic" | "check") => void;
  /** Stops a card's countdown; it then waits for a press like any other. */
  cancelCountdown: (id: string) => void;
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
  const base = { id: newCardId(), at: Date.now(), approval: "approval" in action ? action.approval : undefined };
  const unavailable: GoogleSave | undefined = "approvalUnavailable" in action && action.approvalUnavailable
    ? { state: "failed", error: GOOGLE_APPROVAL_UNAVAILABLE } : undefined;
  switch (action.type) {
    case "show_draft":
      return { ...base, kind: "draft", draftKind: action.kind ?? "email", to: action.to, subject: action.subject, body: action.body, gmail: unavailable };
    case "show_answer":
      return { ...base, kind: "answer", title: action.title, body: action.body };
    case "save_note":
      return { ...base, kind: "note", title: action.title, body: action.body, saved: !action.failed && Boolean(action.noteId) };
    case "read_page":
      return { ...base, kind: "page", url: action.url, ok: action.ok, title: action.title, reason: action.reason };
    case "send_email":
      return { ...base, kind: "send", to: action.to, subject: action.subject, body: action.body, gmail: unavailable ?? { state: "idle" } };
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
        calendar: unavailable ?? { state: "idle" },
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
    case "send":
      return card.gmail.state === "saved" ? "Sent" : card.countdownUntil ? "Sending soon" : "Email to send";
    case "tool":
      return card.tool === "calendar"
        ? "Google Calendar"
        : card.tool === "gmail"
          ? "Gmail"
          : card.tool === "facebook"
            ? "Facebook Page"
            : "Connections";
  }
}

/** "Fri 12 Dec, 3:00 to 4:00 PM" in the event's own zone; all-day events show their dates. */
export function eventWhen(card: Extract<ActionCard, { kind: "event" }>): string {
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(card.start);
  const opts: Intl.DateTimeFormatOptions = { timeZone: allDay ? "UTC" : card.timeZone };
  const start = new Date(allDay ? `${card.start}T00:00:00Z` : card.start);
  const end = new Date(allDay ? `${card.end}T00:00:00Z` : card.end);
  if (Number.isNaN(start.getTime())) return card.start;
  const day = (d: Date) => d.toLocaleDateString("en-PH", { ...opts, weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (allDay) {
    // The API stores the day after the final day as its exclusive end.
    const last = new Date(end.getTime() - 86_400_000);
    return day(start) === day(last) ? `${day(start)}, all day` : `${day(start)} through ${day(last)}, all day`;
  }
  const time = (d: Date) => d.toLocaleTimeString("en-PH", { ...opts, hour: "numeric", minute: "2-digit" });
  const endDate = day(start) === day(end) ? "" : day(end) + ", ";
  return `${day(start)}, ${time(start)} to ${endDate}${time(end)} · ${card.timeZone}`;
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
    case "send":
      return `${card.subject || "Email"} · to ${card.to}`;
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
    case "send":
      return card.subject ? `Subject: ${card.subject}\n\n${card.body}` : card.body;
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

/** The bar that empties while an action counts down to running on its own, with Undo. */
export function Countdown({ until, verb, onUndo }: { until: number; verb: string; onUndo: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const [duration] = useState(() => Math.max(0, until - Date.now()));
  const seconds = Math.max(1, Math.ceil((until - now) / 1000));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="action-card-countdown" role="timer">
      <span className="action-card-countdown-bar" style={{ animationDuration: `${duration}ms` }} />
      <span className="action-card-countdown-text">
        {verb} in {seconds} {seconds === 1 ? "second" : "seconds"}. Say &ldquo;stop&rdquo; or
      </span>
      <button type="button" className="action-card-btn action-card-btn-primary" onClick={onUndo}>
        Undo
      </button>
    </div>
  );
}

function mailtoFor(card: Extract<ActionCard, { kind: "draft" }>): string {
  return `mailto:${encodeURIComponent(card.to ?? "")}?subject=${encodeURIComponent(card.subject)}&body=${encodeURIComponent(card.body)}`;
}

/** The buttons under a card; `full` is the expanded view, which has no Expand button. */
function GoogleCardButton({ card, google }: { card: GoogleCard; google: GoogleCardActions }) {
  const save = card.kind === "event" ? card.calendar : card.gmail;
  if (save?.state === "failed") return null;
  if (save?.state === "saved") {
    return save.link ? (
      <a className="action-card-btn" href={save.link} target="_blank" rel="noopener noreferrer">
        {card.kind === "event" ? "Open in Calendar" : "Open in Gmail"}
      </a>
    ) : null;
  }
  if (card.kind !== "draft" && card.countdownUntil && save?.state === "idle") {
    return <Countdown until={card.countdownUntil} verb={card.kind === "send" ? "Sending" : "Adding"}
      onUndo={() => google.cancelCountdown(card.id)} />;
  }
  if (save?.state === "check") {
    return <button type="button" className="action-card-btn" onClick={() => google.submit(card, "check")}>Check status</button>;
  }
  if (!card.approval || google.connected === false) {
    return <button type="button" className="action-card-btn" onClick={google.openConnections}>Check Google access</button>;
  }
  const label = card.kind === "event" ? "Add to Google Calendar" : card.kind === "send" ? "Send" : "Save to Gmail drafts";
  return (
    <button type="button" className="action-card-btn action-card-btn-primary"
      disabled={save?.state === "saving" || google.connected === null}
      onClick={() => google.submit(card, "manual")}>
      {save?.state === "saving" ? "Waiting for Google…" : label}
    </button>
  );
}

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
      {google && (card.kind === "send" || card.kind === "event" || (card.kind === "draft" && card.draftKind === "email")) && (
        <GoogleCardButton card={card} google={google} />
      )}
      {card.kind === "draft" || card.kind === "answer" || (card.kind === "send" && card.gmail.state !== "saved") || (card.kind === "note" && card.body) ? (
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
      {card.approval && (
        <p className="action-card-hint">{card.kind === "send" ? "From" : "Google account"} · {card.approval.account}</p>
      )}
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
      ) : card.kind === "send" ? (
        <>
          <dl className="action-card-facts">
            <div>
              <dt>To</dt>
              <dd>{card.to}</dd>
            </div>
          </dl>
          {card.subject ? <h3 className="action-card-title">{card.subject}</h3> : null}
          <div className="action-card-body" data-full={full ? "true" : undefined}>
            {card.body}
          </div>
          <p className="action-card-hint" role="status">
            {card.gmail.state === "saved"
              ? "Sent from your Gmail."
              : card.gmail.error ? card.gmail.error
              : !card.approval ? "Check Google access and ask for a new card."
              : card.gmail.state === "saving" ? "Waiting for Gmail to confirm."
              : card.countdownUntil ? "Undo stops this email."
              : "Nothing is sent until you press Send."}
          </p>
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
          <p className="action-card-hint" role="status">
            {card.calendar.state === "saved"
              ? "It is on your calendar."
              : card.calendar.error ? card.calendar.error
              : !card.approval ? "Check Google access and ask for a new card."
              : card.calendar.state === "saving" ? "Waiting for Calendar to confirm."
              : card.countdownUntil ? "Undo stops this calendar addition."
              : `Review the details before adding.${card.attendees?.length ? " Google may email the guests." : ""}`}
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
      {card.kind === "draft" && card.gmail?.error ? (
        <p className="action-card-hint">{card.gmail.error ?? "It could not be saved to Gmail."}</p>
      ) : null}
      <CardButtons card={card} full={full} onExpand={onExpand} onOpenNotes={onOpenNotes} google={google} />
    </>
  );
}

/** How long the "done" moment plays before the card shrinks to one line. */
const DONE_MOMENT_MS = 1700;

/** True once the person's approval went through: the event is on the calendar, the draft is in Gmail. */
function isDone(card: ActionCard): boolean {
  return (
    (card.kind === "event" && card.calendar.state === "saved") ||
    (card.kind === "draft" && card.gmail?.state === "saved") ||
    (card.kind === "send" && card.gmail.state === "saved")
  );
}

function doneLabel(card: ActionCard): string {
  return card.kind === "event" ? "Added to Calendar" : card.kind === "draft" ? "Saved to Gmail drafts" : card.kind === "send" ? "Sent" : "Done";
}

function doneLink(card: ActionCard): string | null {
  if (card.kind === "event") return card.calendar.link ?? null;
  if (card.kind === "draft") return card.gmail?.link ?? "https://mail.google.com/mail/u/0/#drafts";
  if (card.kind === "send") return card.gmail.link ?? null;
  return null;
}

/**
 * The moment an approval goes through, drawn over the card: an envelope flies off for an email,
 * a calendar page drops in for an event, then a tick draws and the words rise into view.
 */
function DoneMoment({ card }: { card: ActionCard }) {
  const email = card.kind === "draft" || card.kind === "send";
  return (
    <div className="done-moment" data-kind={email ? "email" : "event"} role="status">
      <svg className="done-moment-art" viewBox="0 0 64 64" aria-hidden="true">
        {email ? (
          <g className="done-moment-envelope">
            <rect x="12" y="20" width="40" height="26" rx="4" />
            <path d="M13 22 L32 35 L51 22" />
          </g>
        ) : (
          <g className="done-moment-calendar">
            <rect x="14" y="16" width="36" height="34" rx="5" />
            <path d="M14 26 H50 M23 12 V20 M41 12 V20" />
          </g>
        )}
        <circle className="done-moment-ring" cx="32" cy="32" r="22" />
        <path className="done-moment-tick" d="M22 33 L29 40 L43 25" />
      </svg>
      <span className="done-moment-label">
        {card.kind === "send" ? `Sent to ${card.to}` : email ? "Saved to your Gmail drafts" : "Added to your calendar"}
      </span>
    </div>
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

  // A card the person approved plays its "done" moment, then shrinks to one line.
  const [celebrating, setCelebrating] = useState<Set<string>>(() => new Set());
  const [compact, setCompact] = useState<Set<string>>(() => new Set(cards.filter(isDone).map((c) => c.id)));
  const seenDone = useRef<Set<string>>(new Set(cards.filter(isDone).map((c) => c.id)));

  // One card is open at a time, so the column fits the screen: the newest one still waiting on
  // the person, until another is picked. The others fold to their title, like a stack.
  const pendingId = (skip?: string) => newestFirst.find((c) => c.id !== skip && isDeliverable(c) && !isDone(c))?.id ?? null;
  const newestPending = pendingId();
  const reduceMotion = useReducedMotion();
  const [openId, setOpenId] = useState<string | null>(newestPending);
  const newestId = newestFirst[0]?.id ?? null;
  useEffect(() => setOpenId(newestPending ?? newestId), [newestId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    for (const card of cards) {
      if (!isDone(card) || seenDone.current.has(card.id)) continue;
      seenDone.current.add(card.id);
      setCelebrating((prev) => new Set(prev).add(card.id));
      window.setTimeout(() => {
        setCelebrating((prev) => {
          const next = new Set(prev);
          next.delete(card.id);
          return next;
        });
        setCompact((prev) => new Set(prev).add(card.id));
        // The next card still waiting on the person opens by itself.
        setOpenId((current) => (current === card.id ? pendingId(card.id) : current));
      }, DONE_MOMENT_MS);
    }
  }, [cards]); // eslint-disable-line react-hooks/exhaustive-deps

  const openCard = shown.some((c) => c.id === openId) ? openId : (newestPending ?? newestId);
  return (
    <div className={`action-cards action-cards-${side}`} aria-label={side === "right" ? "What Cece made" : "What Cece did"}>
      <AnimatePresence initial={false} mode="popLayout">
        {shown.map((card) => {
          const done = compact.has(card.id) && !celebrating.has(card.id);
          // A card counting down never folds: its Undo must stay in reach until it runs.
          const counting = (card.kind === "send" || card.kind === "event") && Boolean(card.countdownUntil);
          const folded = !done && !counting && card.id !== openCard && isDeliverable(card);
          return (
          <motion.article
            key={card.id}
            layout={!reduceMotion && !counting}
            className="action-card"
            data-kind={card.kind}
            data-folded={folded ? "true" : undefined}
            data-done={done ? "true" : celebrating.has(card.id) ? "moment" : undefined}
            data-ok={
              card.kind === "page"
                ? String(card.ok)
                : card.kind === "note"
                  ? String(card.saved)
                  : card.kind === "tool" && card.failed
                    ? "false"
                    : undefined
            }
            initial={reduceMotion || counting ? false : { opacity: 0, x: side === "right" ? 24 : -24, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0, x: side === "right" ? 16 : -16, scale: 0.98 }}
            transition={reduceMotion || counting ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 30 }}
          >
            {done ? (
              <div className="action-card-doneline">
                <span className="action-card-donecheck" aria-hidden="true">
                  <CheckIcon size={12} />
                </span>
                <span className="action-card-donetext">
                  <b>{doneLabel(card)}</b> · {cardTitle(card)}
                </span>
                {doneLink(card) ? (
                  <a className="action-card-donelink" href={doneLink(card)!} target="_blank" rel="noopener noreferrer" aria-label="Open it">
                    ↗
                  </a>
                ) : null}
                <button type="button" className="action-card-close" aria-label="Dismiss card" onClick={() => onDismiss(card.id)}>
                  <CloseIcon size={12} />
                </button>
              </div>
            ) : (
              <>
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
              </>
            )}
            {celebrating.has(card.id) ? <DoneMoment card={card} /> : null}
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
