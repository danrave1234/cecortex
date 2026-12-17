"use client";

import { type Ref, useCallback, useEffect, useRef, useState } from "react";
import { noticeTitles, type NoticeFeed, type OwnerNotice } from "../lib/ownerNotices";

const storageKey = (scope: string) => "cece:read:v1:" + scope;
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);

function readIds(scope: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(storageKey(scope)) ?? "[]");
    return Array.isArray(ids) ? ids.filter(validId).slice(-600) : [];
  } catch {
    return [];
  }
}

type State = {
  identity: string;
  feed?: NoticeFeed;
  status: "ready" | "denied" | "failed";
  read: string[];
  temporary?: boolean;
};

export function useOwnerNotifications(slug: string, viewer: string | undefined, day: string, revision: number) {
  // The lookup key stays in memory. Only the server's opaque scope and IDs go to storage.
  const identity = JSON.stringify([slug, viewer]);
  const [state, setState] = useState<State>();
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt(value => value + 1), []);
  const current = state?.identity === identity ? state : undefined;
  const memory = useRef<{scope: string; ids: string[]} | null>(null);

  useEffect(() => {
    if (!viewer) return;
    let controller: AbortController | undefined;
    const load = async () => {
      controller?.abort();
      if (document.hidden) {
        setState(undefined);
        return;
      }
      controller = new AbortController();
      const {signal} = controller;
      try {
        const query = new URLSearchParams({tenantId: slug, day});
        const res = await fetch(`/api/cece/notifications?${query}`, {cache:"no-store", signal});
        if (signal.aborted) return;
        if (res.status === 401 || res.status === 403) {
          setState({identity, status:"denied", read:[]});
          return;
        }
        if (!res.ok) throw new Error();
        const feed: NoticeFeed = await res.json();
        if (signal.aborted) return;
        if (!validId(feed.scope) || !Array.isArray(feed.items) ||
            !feed.items.every(item => validId(item.id) && Object.hasOwn(noticeTitles, item.kind))) throw new Error();
        const temporary = memory.current?.scope === feed.scope ? memory.current.ids : undefined;
        setState({identity, feed, status:"ready", read:temporary ?? readIds(feed.scope), temporary:!!temporary});
      } catch {
        if (!signal.aborted) setState({identity, status:"failed", read:[]});
      }
    };
    const hide = () => {
      controller?.abort();
      setState(undefined);
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void load(); };
    void load();
    document.addEventListener("visibilitychange", load);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      controller?.abort();
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [slug, viewer, identity, day, revision, attempt]);

  const items = current?.feed?.items ?? [];
  const read = new Set(current?.read);
  const unread = items.filter(item => !read.has(item.id)).length;
  const acknowledge = (selected: OwnerNotice[]) => {
    const scope = current?.feed?.scope;
    if (!scope) return;
    const ids = [...new Set([...readIds(scope), ...read, ...selected.map(item => item.id)])].slice(-600);
    try {
      localStorage.setItem(storageKey(scope), JSON.stringify(ids));
      memory.current = null;
    } catch {
      memory.current = {scope, ids};
    }
    setState(prev => prev?.feed?.scope === scope ? {...prev, read:ids, temporary:!!memory.current} : prev);
  };
  return {current, items, read, unread, acknowledge, refresh};
}

type Center = ReturnType<typeof useOwnerNotifications>;

export function NoticeButton({
  center,
  open,
  onClick,
  buttonRef,
}: {
  buttonRef?: Ref<HTMLButtonElement>;
  center: Center;
  open: boolean;
  onClick: () => void;
}) {
  const { unread, current } = center;
  if (!current || current.status === "denied") return null;
  return (
    <button
      type="button"
      ref={buttonRef}
      className="owner-bell"
      aria-expanded={open}
      aria-label={current.status === "failed" ? "Notifications unavailable" : `Notifications, ${unread} unread`}
      title="In-app notifications"
      onClick={() => {
        center.refresh();
        onClick();
      }}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4.5 8a5.5 5.5 0 1 1 11 0c0 4 2 4.5 2 6H2.5c0-1.5 2-2 2-6ZM8 17a3 3 0 0 0 4 0" />
      </svg>
      {unread > 0 && <span>{unread > 99 ? "99+" : unread}</span>}
    </button>
  );
}

function when(item: OwnerNotice) {
  if (!item.at) return null;
  const date = new Date(item.urgency ? item.at : item.at + "T00:00:00");
  return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, {
    dateStyle:"medium", timeStyle:item.urgency ? "short" : undefined,
  }) : null;
}

export function NoticePanel({center, navigate}: {center: Center; navigate: (view: "brief" | "usage" | "leads" | "tasks") => void}) {
  const {current, items, read, unread, acknowledge, refresh} = center;
  return (
    <section className="owner-notices" aria-label="In-app notices">
      <p>In-app notices only. Phone calls are unavailable until configured separately.</p>
      {!current && <p role="status">Loading notifications…</p>}
      <div className="notice-actions">
        <span role="status">{current?.status === "ready" ? `${unread} unread` : null}</span>
        <button type="button" onClick={refresh}>Refresh</button>
        <button type="button" disabled={!unread} onClick={() => acknowledge(items)}>Mark all read</button>
      </div>
      {current?.status === "failed" && <p role="alert">Could not load notifications. Try refreshing.</p>}
      {current?.feed?.partial && <p role="status">Some notices could not be loaded. Try refreshing.</p>}
      {current?.temporary && <p role="status">Read marks are temporary because browser storage is unavailable.</p>}
      {current?.feed && !current.feed.partial && !items.length && <p>No notifications right now.</p>}
      {!!items.length && (
        <>
          <ul>
            {items.map(item => {
              const seen = read.has(item.id);
              const task = item.kind === "task" || item.kind === "taskFailed";
              const credit = item.kind === "low" || item.kind === "empty";
              return (
                <li key={item.id} data-read={seen}>
                  <strong>{noticeTitles[item.kind]}</strong>
                  <p>{item.urgency === "urgent" ? "Urgent · " : item.urgency === "important" ? "Important · " : ""}
                    {credit ? "Check your workspace balance." : when(item)}</p>
                  <div className="notice-actions">
                    {!item.urgency && <button type="button" onClick={() => navigate(task ? "tasks" : item.kind === "followup" ? "leads" : credit ? "usage" : "brief")}>
                      {task ? "View tasks" : item.kind === "followup" ? "Review leads" : credit ? "View credits" : "Review strategy"}
                    </button>}
                    <button type="button" disabled={seen} onClick={() => acknowledge([item])}>{seen ? "Read" : "Mark read"}</button>
                  </div>
                </li>
              );
            })}
          </ul>
          <p>Includes up to 50 recent important or urgent events. Read marks apply only to this browser.</p>
        </>
      )}
    </section>
  );
}
