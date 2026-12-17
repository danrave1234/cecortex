"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

type Directory = "workspaces" | "accounts";
type Metric = "replies" | "listening" | "cost";

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

// Index only server-rendered directory fields. Never read form inputs or action feedback.
function readRow(row: HTMLTableRowElement, directory: Directory) {
  const cells = Array.from(row.cells);
  const field = (index: number) => cells[index]?.textContent?.trim() ?? "";
  const name = cells[0]?.querySelector("strong")?.textContent ?? "";
  const detail = cells[0]?.querySelector("small")?.textContent ?? "";
  const cost = field(6).split(" / ")[0] ?? "";
  return {
    row, name, detail, index: row.rowIndex,
    search: normalize([name, detail, field(1), directory === "accounts" ? field(2) : ""].join(" ")),
    status: field(5),
    replies: Number(field(3)),
    listening: parseFloat(field(4)),
    minutes: field(4),
    // Sub-cent values tie above zero. The server exposes no exact amount.
    cost: cost.startsWith("<") ? Number.EPSILON : Number(cost.replace("$", "")),
    costLabel: cost,
  };
}

type Entry = ReturnType<typeof readRow>;

function Usage({ entries, partial, open }: {
  entries: Entry[];
  partial: boolean;
  open: (entry: Entry) => void;
}) {
  const [metric, setMetric] = useState<Metric>("replies");
  const ranked = [...entries].sort((a, b) => b[metric] - a[metric] || a.name.localeCompare(b.name));
  const count = entries.reduce((sum, item) => sum + item.replies, 0);
  return (
    <div className="adm-review">
      <div className="adm-review-head">
        <strong>{count.toLocaleString("en-US")} {count === 1 ? "reply" : "replies"} this month</strong>
        <label>Rank by
          <select value={metric} onChange={event => setMetric(event.target.value as Metric)}>
            <option value="replies">Model replies</option>
            <option value="listening">Listening time</option>
            <option value="cost">Monthly cost</option>
          </select>
        </label>
      </div>
      <p className="adm-note">
        {partial && <strong>Partial usage. </strong>}
        Ranked by the rounded figures shown for matching workspaces. Select a name to open its credit details.
      </p>
      <ol className="adm-usage-list">
        {ranked.map(entry => (
          <li key={entry.index}>
            <button type="button" onClick={() => open(entry)}>
              {entry.name}<small>{entry.detail}</small>
            </button>
            <span data-selected={metric === "replies"}><small>Replies</small>{entry.replies}</span>
            <span data-selected={metric === "listening"}><small>Listening</small>{entry.minutes}</span>
            <span data-selected={metric === "cost"}><small>Cost (USD)</small>{entry.costLabel}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function DirectoryTools({ table, directory }: { table: HTMLTableElement; directory: Directory }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [partial, setPartial] = useState(false);
  const [review, setReview] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pendingFocus = useRef<HTMLTableRowElement | null>(null);
  const workspace = directory === "workspaces";

  useEffect(() => {
    const refresh = () => {
      const rows = Array.from(table.tBodies[0]?.rows ?? []).filter(row => row.cells.length > 1);
      const labels = Array.from(table.tHead?.rows[0]?.cells ?? [], cell => cell.textContent ?? "");
      rows.forEach(row => Array.from(row.cells).forEach((cell, index) => {
        cell.dataset.label = labels[index];
      }));
      const notice = table.closest(".adm-main")?.querySelector(":scope > .adm-msg:not(.adm-msg-error)");
      setPartial(Boolean(notice));
      setEntries(rows.map(row => readRow(row, directory)));
    };
    refresh();
    // Server actions can refresh cells or replace rows in place.
    const observer = new MutationObserver(refresh);
    observer.observe(table, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      table.hidden = false;
      for (const row of table.rows) row.hidden = false;
      table.querySelectorAll("tr[tabindex='-1']").forEach(row => row.removeAttribute("tabindex"));
      table.querySelectorAll("td[data-label]").forEach(cell => cell.removeAttribute("data-label"));
    };
  }, [table, directory]);

  const matches = useMemo(() => {
    const terms = normalize(query).trim().split(/\s+/);
    return entries.filter(entry =>
      (!status || entry.status === status) && terms.every(term => entry.search.includes(term)));
  }, [entries, query, status]);

  useEffect(() => {
    const visible = new Set(matches);
    table.hidden = entries.length > 0 && (review || !matches.length);
    for (const entry of entries) entry.row.hidden = !visible.has(entry);
    if (!review && pendingFocus.current) {
      const row = pendingFocus.current;
      pendingFocus.current = null;
      row.tabIndex = -1;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "center" });
    }
  }, [entries, matches, review, table]);

  if (!entries.length) return null;
  return (
    <div className="adm-tools">
      <div className="adm-search" role="search" aria-label={directory}>
        <input ref={input} type="search" aria-label={`Search ${directory}`} value={query}
          autoComplete="off" placeholder={workspace ? "Search name, slug or owner" : "Search email, username or workspace"}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === "Escape") setQuery(""); }} />
        {workspace && (
          <select aria-label="Credit status" value={status} onChange={event => setStatus(event.target.value)}>
            <option value="">All credit statuses</option>
            {["Active", "Low", "Out of credits", "Unknown"].map(label => <option key={label}>{label}</option>)}
          </select>
        )}
        {workspace && (
          <button className="adm-pill" type="button" aria-pressed={review} onClick={() => setReview(!review)}>
            {review ? "Back to workspaces" : "Review usage"}
          </button>
        )}
        {(query || status) && (
          <button type="button" className="adm-reset" aria-label={`Reset ${directory}`}
            onClick={() => { setQuery(""); setStatus(""); input.current?.focus(); }}>Reset</button>
        )}
      </div>
      <p className="adm-count" role="status">
        {matches.length ? `${matches.length} of ${entries.length} ${directory}` : `No matching ${directory}.`}
      </p>
      {review && matches.length > 0 && (
        <Usage entries={matches} partial={partial} open={entry => { pendingFocus.current = entry.row; setReview(false); }} />
      )}
    </div>
  );
}

// The overview owns both tables on the server. Mount one toolbar before each
// without cloning, reordering or remounting the permission-checked forms.
export function OverviewTools({ anchor }: { anchor: RefObject<HTMLFormElement | null> }) {
  const [targets, setTargets] = useState<{
    host: HTMLElement;
    table: HTMLTableElement;
    directory: Directory;
  }[]>([]);
  useEffect(() => {
    const main = anchor.current?.closest(".adm-main");
    if (!main) return;
    const targets = Array.from(main.querySelectorAll<HTMLTableElement>(".adm-section .adm-table")).flatMap(table => {
      const heading = table.tHead?.rows[0]?.cells[0]?.textContent;
      const directory: Directory | null = heading === "Workspace" ? "workspaces" : heading === "Email" ? "accounts" : null;
      const wrap = table.closest(".adm-table-wrap");
      if (!directory || !wrap) return [];
      const host = document.createElement("div");
      wrap.before(host);
      wrap.setAttribute("data-directory", directory);
      return [{ host, table, directory, wrap }];
    });
    setTargets(targets);
    return () => targets.forEach(({ host, wrap }) => {
      host.remove();
      wrap.removeAttribute("data-directory");
    });
  }, [anchor]);
  return targets.map(({ host, table, directory }) =>
    createPortal(<DirectoryTools table={table} directory={directory} />, host, directory));
}
