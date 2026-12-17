import { useState, useEffect, useRef } from "react";
import {
  methodComparison,
  approaches,
  paymentReview,
  type SpendIndex,
  type SpendEntry,
  adCoverage,
  adScenario,
  saleReview,
  centsOf,
  currencies,
  active,
  draft,
  due,
  followUpOrder,
  campaignKey,
  duplicate,
  fields,
  parseLead,
  report,
  stages,
  stageLabel,
  leadIndustry,
  type Lead,
  type SavedLead,
} from "../lib/leadDesk";
import { parseLeadCsv } from "../lib/leadCsv";
import { RecordPayment } from "./RecordPayment";

const money = (currency: string, amount: number) =>
  `${currency} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const baseLabels = {
  name: "Name",
  contact: "Phone, email or handle",
  source: "Source",
  campaign: "Campaign or ad",
  property: "Product or service",
  budget: "Budget range",
  notes: "Next step or preferences",
  next: "Follow-up date",
};
type GroupKind = "untagged" | "balances" | "overdue" | "closed" | "open" | "undated";
const tabs = ["Due now", "All", "By campaign"] as const;
type StoreSpend = (entry: SpendEntry, amount?: string, currency?: string) => Promise<void>;
function SavedSpend({ entry, store }: { entry?: SpendEntry; store: StoreSpend }) {
  const [confirm, setConfirm] = useState(false);
  if (!entry?.saved) return null;
  const saved = entry.saved;
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <span>Saved ad spend: {money(saved.currency, Number(saved.amount))}</span>
      {entry.basis !== saved.basis && (
        <small>Campaign records changed. Check dates, currency and total before re-entering spend.</small>
      )}
      {confirm ? (
        <div className="ld-actions">
          <button onClick={() => void store(entry)}>Confirm removal</button>
          <button onClick={() => setConfirm(false)}>Keep</button>
        </div>
      ) : (
        <button onClick={() => setConfirm(true)}>Remove ad spend</button>
      )}
    </div>
  );
}
function SpendCheck({
  row,
  entry,
  store,
}: {
  row: ReturnType<typeof report>[number];
  entry?: SpendEntry;
  store: StoreSpend;
}) {
  const coverage = adCoverage(row);
  const saved = entry?.saved;
  const original = saved && saved.basis === entry?.basis && saved.currency === coverage?.currency ? saved.amount : "";
  const [spend, setSpend] = useState(original);
  if (!row.campaign || !row.won) return null;
  if (!coverage)
    return (
      <small>
        To check ad spend, record every win’s sale and direct cost in one currency. Mixed currencies cannot be combined.
      </small>
    );
  const fmt = (n: number) => money(coverage.currency, n / 100);
  const result = adScenario(row, spend);
  return (
    <details style={{ minWidth: 0 }}>
      <summary style={{ cursor: "pointer", paddingBlock: 10 }}>Check ad spend</summary>
      <div style={{ display: "grid", gap: 8, minWidth: 0 }}>
        <small>
          Preview only until saved. Saving replaces the previous total. Use the total spend for this source and campaign
          across all records shown, not a daily budget. Leave blank if the dates or records don’t match.
        </small>
        {coverage.available < 0 ? (
          <span>Direct costs already exceed sales by {fmt(-coverage.available)}.</span>
        ) : (
          <span>Sales available to cover ads: {fmt(coverage.available)}</span>
        )}
        <label>
          Total ad spend ({coverage.currency})
          <input
            style={{ minWidth: 0, width: "100%", boxSizing: "border-box" }}
            inputMode="decimal"
            autoComplete="off"
            maxLength={13}
            value={spend}
            onChange={(e) => setSpend(e.target.value)}
          />
        </label>
        {spend && !result && (
          <small role="alert">Enter a nonnegative amount, up to 10 digits and 2 decimals. No commas.</small>
        )}
        {result && entry?.basis && (
          <button disabled={original === spend} onClick={() => void store(entry, spend, coverage.currency)}>
            {saved ? "Replace ad spend" : "Save ad spend"}
          </button>
        )}
        {result && (
          <div role="status" style={{ display: "grid", gap: 6 }}>
            <strong>
              {result.remaining < 0
                ? `Shortfall: ${fmt(-result.remaining)}`
                : result.remaining === 0
                  ? "Exactly covers direct costs and ads."
                  : `Sales after direct costs and ads: ${fmt(result.remaining)}`}
            </strong>
            <span>
              {result.collectedRemaining === null
                ? "Collections comparison unavailable: missing payment totals."
                : `Collections after costs and ads: ${fmt(result.collectedRemaining)}`}
            </span>
            <small>
              {result.remaining < 0
                ? "Check sale prices, direct costs and campaign attribution before increasing spend."
                : result.collectedRemaining !== null && result.collectedRemaining < 0
                  ? "Check outstanding balances and payment terms."
                  : "Check overhead and any missing costs before comparing campaigns."}{" "}
              Excludes overhead. Not net profit or verified cash flow.
            </small>
          </div>
        )}
      </div>
    </details>
  );
}
export function LeadPanel({
  slug,
  today,
  changed,
  businessProfile,
  initialId,
  saleVersion,
  initialCampaign,
  compareMethods,
}: {
  compareMethods?: boolean;
  initialCampaign?: string;
  saleVersion?: string;
  initialId?: string;
  slug: string;
  today: string;
  changed: () => void;
  businessProfile?: string;
}) {
  const industry = leadIndustry(businessProfile);
  const realty = industry === "realty";
  const labels = {
    ...baseLabels,
    property: realty ? "Property or area" : industry === "events" ? "Event or service" : baseLabels.property,
  };
  const displayStage = (stage: Lead["stage"]) => stageLabel(stage, businessProfile);
  const [spending, setSpending] = useState<SpendIndex>();
  const [items, setItems] = useState<SavedLead[]>([]);
  const [mode, setMode] = useState<"list" | "edit" | "import">("list");
  const [campaign, setCampaign] = useState(initialCampaign);
  const [tab, setTab] = useState<(typeof tabs)[number]>(initialCampaign ? "By campaign" : "All");
  const [group, setGroup] = useState<{
    source: string;
    campaign: string;
    kind: GroupKind;
    approach?: string;
    currency?: string;
  }>();
  function switchGroup(next?: typeof group) {
    setGroup(next);
    setReply(undefined);
    setRemove("");
    setLimit(12);
    setInfo("");
    setError("");
    top.current?.focus();
    top.current?.scrollIntoView({ block: "start" });
  }
  const [selected, select] = useState(initialId);
  const [search, setSearch] = useState("");
  const [savedSale, setSavedSale] = useState<Lead>();
  const [won, setWon] = useState(false);
  const [editing, setEditing] = useState<SavedLead>();
  const [preview, setPreview] = useState<Lead[]>([]);
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [reply, setReply] = useState<{ id: string; taglish: boolean }>();
  const [remove, setRemove] = useState("");
  const [limit, setLimit] = useState(12);
  const top = useRef<HTMLDivElement>(null);
  const url = "/api/cece/leads?tenantId=" + encodeURIComponent(slug);
  async function request(data?: object, signal?: AbortSignal) {
    const res = await fetch(data ? url : url + "&spend=1", {
      cache: "no-store",
      signal,
      ...(data ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
    });
    const json = await res.json();
    if (!res.ok) throw Error(json.error || "Could not open your leads.");
    return json;
  }
  const verifying = useRef<AbortController | null>(null);
  useEffect(() => () => verifying.current?.abort(), [slug]);
  async function checkDraft(row: SavedLead, taglish: boolean, copy?: string) {
    if (busy || verifying.current) return;
    const controller = new AbortController();
    verifying.current = controller;
    setBusy(true);
    setReply(undefined);
    setInfo("");
    setError("");
    try {
      const data = await request(undefined, controller.signal);
      const latest: SavedLead[] = data.items;
      if (controller.signal.aborted) return;
      const current = latest.find((item) => item.id === row.id);
      setItems(latest);
      setSpending(data.spend ?? undefined);
      if (!current || !active(current)) {
        setError("Draft blocked. This inquiry is closed, unavailable or opted out.");
        return;
      }
      if (current.version !== row.version || current.contact !== row.contact || current.name !== row.name) {
        setError("Inquiry changed. Review the latest details before drafting.");
        return;
      }
      const text = draft(current, taglish, businessProfile);
      if (!text || (copy !== undefined && text !== copy)) {
        setError("Draft changed. Review it again.");
        return;
      }
      setReply({ id: row.id, taglish });
      if (copy !== undefined) {
        try {
          await navigator.clipboard.writeText(text);
          setInfo("Copied. Nothing sent.");
        } catch {
          setError("Clipboard unavailable. Nothing was sent.");
        }
      }
    } catch {
      if (!controller.signal.aborted) setError("Could not verify the current inquiry. Refresh before trying again.");
    } finally {
      verifying.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const storeSpend: StoreSpend = async (entry, amount, currency) => {
    if (busy) return;
    setBusy(true);
    setInfo("");
    setError("");
    try {
      const { source, campaign, basis, saved } = entry;
      await request({
        spend: { source, campaign, basis, version: saved?.version, amount, currency, remove: amount === undefined },
      });
      const result = await request();
      setItems(result.items);
      setSpending(result.spend ?? undefined);
      const fresh: SpendEntry | undefined = result.spend?.[campaignKey(entry)];
      const verified =
        result.spend &&
        (amount === undefined
          ? !fresh?.saved
          : fresh?.basis === basis &&
            fresh?.saved?.basis === basis &&
            fresh?.saved?.amount === amount &&
            fresh.saved.currency === currency);
      if (!verified) throw Error("Could not verify saved spend. Refresh before retrying.");
      setInfo(amount === undefined ? "Ad spend removed." : "Ad spend saved.");
    } catch (e) {
      setSpending(undefined);
      setError(e instanceof Error ? e.message : "Refresh to check saved spend.");
    } finally {
      setBusy(false);
    }
  };
  async function load(signal?: AbortSignal) {
    setBusy(true);
    setError("");
    setReply(undefined);
    setRemove("");
    try {
      const result = await request(undefined, signal);
      if (!signal?.aborted) {
        setItems(result.items);
        setSpending(result.spend ?? undefined);
        setReady(true);
      }
    } catch (e) {
      if (!signal?.aborted) {
        setReady(false);
        setItems([]);
        setError(e instanceof Error ? e.message : "Refresh to retry.");
      }
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [slug]);
  function open(next: typeof mode, row?: SavedLead) {
    setWon(row?.stage === "Won");
    setEditing(row);
    setMode(next);
    setReply(undefined);
    setRemove("");
    setPreview([]);
    setError("");
    setInfo("");
    top.current?.focus();
    top.current?.scrollIntoView({ block: "start" });
  }
  /** Saves a payment the owner recorded on a sale, against the version they were looking at. */
  async function savePayment(row: SavedLead, item: Lead, note: string) {
    if (busy) return;
    setBusy(true);
    setInfo("");
    setError("");
    try {
      await request({ id: row.id, version: row.version, item });
      changed();
      setInfo(note);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Payment not saved. Refresh and try again.");
    } finally {
      setBusy(false);
    }
    await load();
  }
  async function save(rows: Lead[], deleting?: SavedLead) {
    if (busy) return;
    setBusy(true);
    setError("");
    let count = 0;
    try {
      if (deleting || editing) {
        const entry = (deleting ?? editing)!;
        await request({ id: entry.id, version: entry.version, ...(deleting ? { remove: true } : { item: rows[0] }) });
      } else {
        const pending = rows.slice();
        while (pending.length) {
          const batch: Lead[] = [];
          while (
            pending.length &&
            batch.length < 20 &&
            new TextEncoder().encode(JSON.stringify([...batch, pending[0]])).length < 7600
          )
            batch.push(pending.shift()!);
          if (!batch.length) throw Error("Shorten the entry.");
          const result = await request({ items: batch });
          count += result.added;
        }
      }
      if (deleting || !editing || (saleVersion !== undefined && rows[0]?.stage !== "Won")) select(undefined);
      else if (saleVersion !== undefined && selected === editing.id) setSavedSale(rows[0]);
      open("list");
      if (!group && !campaign) {
        setSearch("");
        setTab("All");
      }
      setLimit(12);
      changed();
      setInfo(
        deleting
          ? "Lead deleted."
          : editing
            ? "Lead updated."
            : `${count} added · ${rows.length - count} duplicates skipped`,
      );
      await load();
    } catch (e) {
      setBusy(false);
      setError(
        `${count ? count + " saved before stopping. " : ""}${e instanceof Error ? e.message : "Refresh and retry."}`,
      );
    }
  }
  async function previewFile(file: File) {
    setPreview([]);
    setInfo("");
    setBusy(true);
    setError("");
    try {
      if (file.size > 2000000) throw Error("Choose a file under 2 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const text = new TextDecoder(bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : "utf-8", { fatal: true }).decode(
        bytes,
      );
      const result = parseLeadCsv(text);
      const valid: Lead[] = [];
      let invalid = result.skipped,
        duplicates = 0;
      // A suppression row takes precedence over an active copy in the same file.
      const ordered = result.rows.sort(
        (a, b) => Number(b.stage === "Do not contact") - Number(a.stage === "Do not contact"),
      );
      let conflicts = 0;
      for (const row of ordered) {
        const stopped = row.stage === "Do not contact";
        const item = parseLead({ ...row, stage: row.stage ?? "New", next: stopped ? "" : (row.next ?? today) });
        if (stopped && (!item || items.some((x) => active(x) && duplicate(x, item)))) conflicts++;
        if (!item) invalid++;
        else if ([...items, ...valid].some((x) => duplicate(x, item))) duplicates++;
        else valid.push(item);
      }
      if (conflicts)
        throw Error(
          "Check opt-outs before importing. Fix incomplete records and mark existing contacts as Do not contact first.",
        );
      setPreview(valid);
      setInfo(`${valid.length} ready · ${duplicates} duplicates · ${invalid} skipped or over limit`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid file.");
    } finally {
      setBusy(false);
    }
  }
  const focus = selected ? items.find((x) => x.id === selected) : undefined;
  const currentFocus =
    focus &&
    (saleVersion !== undefined
      ? savedSale
        ? JSON.stringify(parseLead(focus)) === JSON.stringify(savedSale)
        : focus.version === saleVersion && (!!saleReview(focus, today) || paymentReview(focus, today) === "upcoming")
      : active(focus));
  const filtered = campaign
    ? items.filter((x) => campaignKey(x) === campaign)
    : selected
      ? focus && currentFocus
        ? [focus]
        : []
      : items.filter((x) =>
          [x.name, x.contact, x.source, x.property, x.campaign, displayStage(x.stage), x.notes]
            .join(" ")
            .toLowerCase()
            .includes(search.trim().toLowerCase()),
        );
  const attention = items.filter((x) => due(x, today)).length;
  const visible =
    tab === "By campaign" && !group
      ? filtered
      : filtered
          .filter((x) => {
            if (!group) return tab !== "Due now" || due(x, today);
            if (campaignKey(x) !== campaignKey(group)) return false;
            if (group.kind === "balances")
              return (
                x.stage === "Won" &&
                x.currency === group.currency &&
                !!x.amount &&
                x.paid !== undefined &&
                centsOf(x.amount) > centsOf(x.paid)
              );
            if (group.kind === "untagged") return !x.approach && (x.stage === "Won" || x.stage === "Lost");
            if (group.kind === "closed")
              return (x.stage === "Won" || x.stage === "Lost") && (!group.approach || x.approach === group.approach);
            return (
              active(x) && (group.kind === "open" || (group.kind === "undated" ? !x.next : !!x.next && x.next < today))
            );
          })
          .sort(followUpOrder(today));
  return (
    <div className="lead-desk" ref={top} tabIndex={-1} aria-busy={busy}>
      {mode === "list" && (
        <>
          <div className="ld-actions">
            <button disabled={busy || !ready} onClick={() => open("edit")}>
              Add lead
            </button>
            <button disabled={busy || !ready} onClick={() => open("import")}>
              Import CSV
            </button>
            <button
              disabled={busy}
              onClick={() => {
                setInfo("");
                void load();
              }}
            >
              Refresh
            </button>
          </div>
          {ready && (
            <>
              <strong>
                {attention} {attention === 1 ? "needs" : "need"} attention · {items.length}{" "}
                {items.length === 1 ? "lead" : "leads"}
              </strong>
              <small>Owner only · Encrypted storage · Manual entry or file import</small>
              {group ? (
                <>
                  <strong>
                    {group.source} · {group.campaign || "No campaign"} · {group.approach ?? group.currency} {group.kind}{" "}
                    ({visible.length})
                  </strong>
                  {search && <small>Filtered by: {search}</small>}
                  <button disabled={busy} onClick={() => switchGroup()}>
                    Back to campaigns
                  </button>
                </>
              ) : campaign ? (
                <button
                  disabled={busy}
                  onClick={() => {
                    setCampaign(undefined);
                    setInfo("");
                    setError("");
                  }}
                >
                  Show all campaigns
                </button>
              ) : selected ? (
                <>
                  <button
                    disabled={busy}
                    onClick={() => {
                      select(undefined);
                      setReply(undefined);
                      setRemove("");
                      setInfo("");
                    }}
                  >
                    Show all leads
                  </button>
                  {!currentFocus ? (
                    <p role="status">
                      {saleVersion !== undefined
                        ? "Sale changed or no longer needs review. Refresh Today."
                        : "This follow-up is no longer active."}
                    </p>
                  ) : null}
                </>
              ) : (
                <>
                  <input
                    type="search"
                    aria-label="Find leads"
                    placeholder={realty ? "Name, listing, campaign or stage" : "Name, interest, campaign or stage"}
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setLimit(12);
                    }}
                  />
                  <div className="ld-actions">
                    {tabs.map((t) => (
                      <button
                        key={t}
                        aria-pressed={tab === t}
                        onClick={() => {
                          setTab(t);
                          setLimit(12);
                          setReply(undefined);
                          setRemove("");
                        }}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
      {busy && <span role="status">Working…</span>}
      {info && <span role="status">{info}</span>}
      {error && <p role="alert">{error}</p>}
      {mode === "edit" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const row = parseLead({
              ...Object.fromEntries(new FormData(e.currentTarget)),
              externalId: editing?.externalId || "",
            });
            if (row) void save([row]);
            else
              setError(
                won
                  ? "Enter the sale and currency first. Collections cannot exceed the sale. Use nonnegative amounts with up to 10 digits and 2 decimal places."
                  : "Check the name, source, contact and date.",
              );
          }}
        >
          <strong>{editing ? "Edit lead" : "New lead"}</strong>
          <label>
            Primary follow-up used (optional)
            <select name="approach" defaultValue={editing?.approach ?? ""}>
              <option value="">Not recorded</option>
              {approaches.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          <small>Choose what actually happened, not a planned action. Nothing is sent.</small>
          {editing?.stage === "Do not contact" ? (
            <>
              <input type="hidden" name="stage" value="Do not contact" />
              <p>Do not contact · outreach disabled</p>
            </>
          ) : (
            <label>
              Stage
              <select
                name="stage"
                onChange={(e) => setWon(e.target.value === "Won")}
                defaultValue={editing?.stage ?? "New"}
              >
                {stages.map((s) => (
                  <option key={s} value={s}>
                    {displayStage(s)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div hidden={!won}>
            <label>
              Sale amount (optional)
              <input
                disabled={!won}
                name="amount"
                inputMode="decimal"
                placeholder="12500.50"
                maxLength={13}
                defaultValue={editing?.amount ?? ""}
              />
            </label>
            <label>
              Sale currency
              <select disabled={!won} name="currency" defaultValue={editing?.currency ?? ""}>
                <option value="">Choose currency</option>
                {currencies.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <small>
              Enter the agreed sale, not the customer’s budget. Leave blank if unknown. Use a decimal point and no
              commas.
            </small>
            <label>
              Total collected so far
              <input
                disabled={!won}
                name="paid"
                inputMode="decimal"
                maxLength={13}
                defaultValue={editing?.paid ?? ""}
              />
            </label>
            <label>
              Payment due date (optional)
              <input type="date" name="paymentDue" disabled={!won} defaultValue={editing?.paymentDue ?? ""} />
            </label>
            <small>
              Use the agreed date for the remaining balance, not the sales follow-up date. Today uses your device date.
              No messages are sent.
            </small>
            <label>
              Direct fulfillment cost
              <input
                disabled={!won}
                name="cost"
                inputMode="decimal"
                maxLength={13}
                defaultValue={editing?.cost ?? ""}
              />
            </label>
            <small>
              Use the sale currency. Replace the total, don’t add just the latest payment. Enter 0 for none or leave
              blank for unknown. Exclude advertising and overhead.
            </small>
          </div>
          {!won && editing?.amount && (
            <small role="alert">
              Saving this stage removes the recorded sale of {money(editing.currency!, Number(editing.amount))} and its
              collection and cost details.
            </small>
          )}
          {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
            <label key={k}>
              {labels[k]}
              <input
                name={k}
                readOnly={editing?.stage === "Do not contact" && (k === "source" || k === "contact")}
                type={k === "next" ? "date" : "text"}
                autoComplete="off"
                maxLength={fields[k]}
                required={k === "name" || k === "source" || (k === "contact" && !editing?.externalId)}
                defaultValue={editing?.[k] ?? (k === "source" ? "Other" : k === "next" ? today : "")}
              />
            </label>
          ))}
          <small>
            Only save authorized inquiries. Do not contact disables drafts and reminders and cannot be reversed here.
          </small>
          <button disabled={busy}>Save lead</button>
        </form>
      )}
      {mode === "import" && (
        <>
          <strong>Review before importing</strong>
          <small>
            Choose a CSV or TSV with a name and a phone, email or lead ID. Optional columns include source, campaign,{" "}
            {realty ? "property" : "product or service"}, budget, stage, notes and follow-up date (YYYY-MM-DD). Up to
            100 rows. Nothing is sent.
          </small>
          <input
            aria-label="Lead file"
            type="file"
            accept=".csv,.tsv,.txt"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void previewFile(file);
            }}
          />
          {!!preview.length && (
            <>
              <small>
                Active leads without a date are due today. Check that you have permission to store each inquiry.
              </small>
              <button disabled={busy} onClick={() => void save(preview)}>
                Import {preview.length} lead{preview.length === 1 ? "" : "s"}
              </button>
              {preview.map((x, i) => (
                <article key={i}>
                  <strong>{x.name}</strong>
                  <span>
                    {x.contact} · {x.source} · {displayStage(x.stage)}
                  </span>
                  <small>{[x.campaign, x.property, x.budget].filter(Boolean).join(" · ")}</small>
                  <button
                    disabled={busy}
                    onClick={() => {
                      setPreview(preview.filter((y) => y !== x));
                      setInfo("Selection updated.");
                    }}
                  >
                    Exclude
                  </button>
                </article>
              ))}
            </>
          )}
        </>
      )}
      {mode !== "list" && (
        <button disabled={busy} onClick={() => open("list")}>
          Cancel
        </button>
      )}
      {mode === "list" && ready && (
        <>
          {campaign && compareMethods && !group && !busy && !report(filtered).some((r) => methodComparison(r)) && (
            <small role="status">Comparison no longer available. Check current outcomes and missing methods.</small>
          )}
          {campaign && !compareMethods && !group && !busy && !spending?.[campaign]?.saved && (
            <small>Saved spend is no longer available for this campaign. Check the current records.</small>
          )}
          {!selected && (!campaign || group) && !visible.length && (
            <p>
              {group?.kind === "untagged"
                ? "No untagged outcomes left in this view."
                : !items.length
                  ? "Add an inquiry or import a CSV file."
                  : tab === "Due now"
                    ? "No matching follow-ups due."
                    : "No matches."}
            </p>
          )}
          {tab === "By campaign" && !group ? (
            <>
              <small>
                {search ? "Filtered results · " : ""}Current lead records, not unique customers. Win rate = won ÷ (won +
                lost). Open and opted-out leads are excluded from the rate.
              </small>
              {!search.trim() && !busy && !spending && (
                <small>Saved spend unavailable. Refresh to check it. Estimates are not saved.</small>
              )}
              {!search.trim() &&
                !busy &&
                spending &&
                Object.entries(spending)
                  .filter(([key, e]) => (!campaign || key === campaign) && e.saved && !e.basis)
                  .map(([key, e]) => (
                    <article key={key}>
                      <strong>
                        {e.campaign} · {e.source} · No matching leads
                      </strong>
                      <SavedSpend entry={e} store={storeSpend} />
                    </article>
                  ))}
              {report(filtered, today).map((r) => {
                const pair = search.trim() ? undefined : methodComparison(r);
                const show = (kind: GroupKind) => switchGroup({ source: r.source, campaign: r.campaign, kind });
                return (
                  <article key={campaignKey(r)} style={{ overflowWrap: "anywhere" }}>
                    <strong>
                      {r.campaign || "No campaign"} · {r.source}
                    </strong>
                    <small>
                      {r.total} {r.total === 1 ? "lead" : "leads"} · {r.open} open · {r.optedOut} opted out
                    </small>
                    <span>
                      {r.won} won · {r.lost} lost ·{" "}
                      {r.closed ? `${r.winRate}% won among ${r.closed} closed` : "No closed leads"}
                    </span>
                    {r.closed > 0 && (
                      <details className="approach-results" open={campaign && compareMethods ? true : undefined}>
                        <summary style={{ cursor: "pointer", paddingBlock: 10 }}>
                          Follow-up methods · {r.closed - r.untagged} of {r.closed} closed{" "}
                          {r.closed === 1 ? "lead" : "leads"} tagged
                        </summary>
                        {pair && (
                          <p>
                            Current gap: {pair.gap} percentage points between {pair.higher.label} and {pair.lower.label}
                            . Compare similar leads before changing your approach.
                          </p>
                        )}
                        <p>
                          One owner-recorded method per lead. These results do not prove which method caused a sale.
                        </p>
                        {r.untagged > 0 && (
                          <>
                            <p>Method not recorded: {r.untagged}. Leave it blank if you’re unsure.</p>
                            <button disabled={busy} onClick={() => show("untagged")}>
                              Review untagged outcomes
                            </button>
                          </>
                        )}
                        {r.approaches.map((a) => (
                          <div key={a.label} style={{ paddingBlock: 8 }}>
                            <strong>{a.label}</strong>
                            <p>
                              {a.won} won · {a.lost} lost · {a.winRate}% win rate
                            </p>
                            {a.closed < 5 && <p>Small sample. Avoid drawing conclusions.</p>}
                            <button
                              disabled={busy}
                              onClick={() =>
                                switchGroup({
                                  source: r.source,
                                  campaign: r.campaign,
                                  kind: "closed",
                                  approach: a.label,
                                })
                              }
                            >
                              Review {a.label}
                            </button>
                          </div>
                        ))}
                      </details>
                    )}
                    {r.won > 0 && (
                      <>
                        <strong>
                          Recorded sales · {r.won - r.unpriced} of {r.won} wins
                        </strong>
                        {Object.entries(r.sales).map(([currency, cents]) => {
                          const f = r.finances[currency]!;
                          const fmt = (n: number) => money(currency, n / 100);
                          return (
                            <div key={currency} style={{ display: "grid", gap: 5 }}>
                              <span>Sales: {fmt(cents)}</span>
                              {f.paidCount > 0 ? (
                                <>
                                  <small>
                                    Payment totals recorded for {f.paidCount} of {f.count} sales in {currency}
                                  </small>
                                  <span>
                                    Collected: {fmt(f.paid)} · Balance: {fmt(f.balance)}
                                  </span>
                                  {f.unpaid > 0 && (
                                    <button
                                      disabled={busy}
                                      onClick={() =>
                                        switchGroup({
                                          source: r.source,
                                          campaign: r.campaign,
                                          kind: "balances",
                                          currency,
                                        })
                                      }
                                    >
                                      Review balances
                                    </button>
                                  )}
                                </>
                              ) : (
                                <small>Collections unknown</small>
                              )}
                              {f.costCount > 0 ? (
                                <>
                                  <small>
                                    Costs recorded for {f.costCount} of {f.count} sales in {currency}
                                  </small>
                                  <span>
                                    Direct costs: {fmt(f.cost)} · After direct costs: {fmt(f.afterCost)}
                                  </span>
                                </>
                              ) : (
                                <small>Direct costs unknown</small>
                              )}
                              {f.matched > 0 && (
                                <small>
                                  Collected less direct costs: {fmt(f.collectedLessCost)} · Both amounts recorded for{" "}
                                  {f.matched} of {f.count}
                                </small>
                              )}
                            </div>
                          );
                        })}
                        {!!r.unpriced && <small>Missing sale amounts: {r.unpriced}. Open outcomes to add them.</small>}
                        <small>
                          Owner entries only. Balances are not necessarily overdue. Each calculation excludes missing
                          entries. These figures exclude advertising and overhead. They do not show net profit.
                        </small>
                      </>
                    )}
                    {!search.trim() && !busy && (
                      <>
                        <SavedSpend entry={spending?.[campaignKey(r)]} store={storeSpend} />
                        <SpendCheck entry={spending?.[campaignKey(r)]} store={storeSpend} row={r} />
                      </>
                    )}
                    {r.closed > 0 && r.closed < 5 && (
                      <small>Small sample. Check more outcomes before comparing campaigns.</small>
                    )}
                    <small>
                      {r.appointments} {displayStage("Viewing").toLowerCase()}
                      {r.appointments === 1 ? "" : "s"} · {r.overdue} overdue · {r.today} due today · {r.undated}{" "}
                      without a date
                    </small>
                    <div className="ld-actions">
                      {!!r.overdue && (
                        <button disabled={busy} onClick={() => show("overdue")}>
                          Review overdue
                        </button>
                      )}
                      {!!r.undated && (
                        <button disabled={busy} onClick={() => show("undated")}>
                          Review undated
                        </button>
                      )}
                      {!!r.open && (
                        <button disabled={busy} onClick={() => show("open")}>
                          View open
                        </button>
                      )}
                      {!!r.closed && (
                        <button disabled={busy} onClick={() => show("closed")}>
                          View outcomes
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </>
          ) : (
            <>
              {visible.slice(0, limit).map((x) => {
                const text = reply && reply.id === x.id ? draft(x, reply.taglish, businessProfile) : "";
                return (
                  <article className="lead-row" key={x.id}>
                    <small>{[x.source, x.campaign].filter(Boolean).join(" · ")}</small>
                    <strong>{x.name}</strong>
                    <span>{displayStage(x.stage)}</span>
                    {active(x) && (
                      <b>
                        {!x.next
                          ? "Set a follow-up"
                          : x.next < today
                            ? "Overdue · " + x.next
                            : x.next === today
                              ? "Due today"
                              : "Follow up · " + x.next}
                      </b>
                    )}
                    {x.approach && <small>Follow-up used: {x.approach}</small>}
                    {x.stage === "Won" && (
                      <b>
                        {x.amount
                          ? `Recorded sale · ${money(x.currency!, Number(x.amount))}`
                          : "Sale amount not recorded"}
                      </b>
                    )}
                    {x.stage === "Won" && x.paymentDue && x.amount && (
                      <small>
                        {x.paid === undefined
                          ? `Payment date ${x.paymentDue} · Verify receipts`
                          : centsOf(x.paid) >= centsOf(x.amount)
                            ? "Paid in full"
                            : `Payment due ${x.paymentDue}`}
                      </small>
                    )}
                    {x.stage === "Won" && x.amount && x.currency && (
                      <small>
                        {x.paid === undefined
                          ? "Collections unknown"
                          : `Collected: ${money(x.currency, Number(x.paid))} · Balance: ${money(x.currency, (centsOf(x.amount) - centsOf(x.paid)) / 100)}`}{" "}
                        ·{" "}
                        {x.cost === undefined
                          ? "Direct costs unknown"
                          : `Direct costs: ${money(x.currency, Number(x.cost))}`}
                      </small>
                    )}
                    {x.stage === "Won" && (
                      <RecordPayment lead={x} busy={busy} onSave={(item, note) => savePayment(x, item, note)} />
                    )}
                    <span>{[x.property, x.budget && `Budget: ${x.budget}`].filter(Boolean).join(" · ")}</span>
                    <small>
                      {x.contact} {x.notes}
                    </small>
                    <div className="ld-actions">
                      <button disabled={busy} onClick={() => open("edit", x)}>
                        Edit
                      </button>
                      {active(x) &&
                        ["English", "Taglish"].map((lang) => (
                          <button key={lang} disabled={busy} onClick={() => void checkDraft(x, lang === "Taglish")}>
                            {lang}
                          </button>
                        ))}
                      <button disabled={busy} onClick={() => setRemove(x.id)}>
                        Delete
                      </button>
                    </div>
                    {remove === x.id && (
                      <>
                        <small>Delete permanently? This also removes the duplicate and opt-out record.</small>
                        <div className="ld-actions">
                          <button disabled={busy} onClick={() => void save([], x)}>
                            Delete permanently
                          </button>
                          <button onClick={() => setRemove("")}>Keep</button>
                        </div>
                      </>
                    )}
                    {text && (
                      <>
                        <small>Draft only · Confirm consent before sending</small>
                        <p>{text}</p>
                        <button disabled={busy} onClick={() => void checkDraft(x, !!reply?.taglish, text)}>
                          Copy draft
                        </button>
                      </>
                    )}
                  </article>
                );
              })}
              {visible.length > limit && <button onClick={() => setLimit(limit + 12)}>Show more</button>}
            </>
          )}
        </>
      )}
    </div>
  );
}
