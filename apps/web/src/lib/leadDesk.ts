import { isValidCalendarTime } from "./connections/calendarTime";
export const stages = ["New", "Contacted", "Qualified", "Viewing", "Offer", "Won", "Lost", "Do not contact"] as const;
export const fields = {
  name: 100,
  contact: 150,
  source: 48,
  campaign: 100,
  property: 140,
  budget: 60,
  externalId: 100,
  next: 10,
  notes: 300,
};
export const currencies = ["PHP", "USD", "SGD", "AUD", "CAD", "EUR", "GBP", "MYR", "AED", "INR"] as const;
export const approaches = [
  "Personalized quote",
  "Phone call",
  "Message reminder",
  "Product demo",
  "Site visit",
  "Discount offer",
  "No follow-up",
] as const;
export type Lead = {
  approach?: (typeof approaches)[number];
  amount?: string;
  currency?: string;
  paid?: string;
  cost?: string;
  paymentDue?: string;
} & Record<keyof typeof fields, string> & { stage: (typeof stages)[number] };
export type SavedLead = Lead & { id: string; version: string };
const validMoney = (value: unknown): value is string =>
  typeof value === "string" && /^\d{1,10}(?:\.\d{1,2})?$/.test(value);
export function centsOf(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export function parseLead(value: unknown): Lead | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  const item = {} as Lead;
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const s = obj[key] ?? "";
    if (typeof s !== "string" || s.length > fields[key] || /[\u0000-\u001f]/.test(s)) return null;
    item[key] = s.trim();
  }
  if (!item.name || !item.source || (!item.contact && !item.externalId) || !stages.some((s) => s === obj.stage))
    return null;
  if (item.next && (item.next.length !== 10 || !isValidCalendarTime(item.next))) return null;
  item.stage = obj.stage as Lead["stage"];
  if (obj.approach !== undefined && obj.approach !== "") {
    const approach = approaches.find((x) => x === obj.approach);
    if (!approach) return null;
    item.approach = approach;
  }
  if (obj.amount !== undefined && obj.amount !== "") {
    if (item.stage !== "Won" || !validMoney(obj.amount) || !currencies.some((c) => c === obj.currency)) return null;
    item.amount = obj.amount;
    item.currency = obj.currency as string;
  }
  for (const key of ["paid", "cost"] as const) {
    const v = obj[key];
    if (v === undefined || v === "") continue;
    if (!item.amount || !validMoney(v) || (key === "paid" && centsOf(v) > centsOf(item.amount))) return null;
    item[key] = v;
  }
  const dueDate = obj.paymentDue;
  if (dueDate !== undefined && dueDate !== "") {
    if (!item.amount || typeof dueDate !== "string" || dueDate.length !== 10 || !isValidCalendarTime(dueDate))
      return null;
    item.paymentDue = dueDate;
  }
  return item;
}
export const active = (item: Lead) => !["Won", "Lost", "Do not contact"].includes(item.stage);
export const due = (item: Lead, today: string) => active(item) && (!item.next || item.next <= today);
export function followUpOrder(today: string) {
  const rank = (x: SavedLead) => (!active(x) ? 4 : !x.next ? 2 : x.next < today ? 0 : x.next === today ? 1 : 3);
  const stage = (x: SavedLead) => (x.stage === "Offer" ? 0 : x.stage === "Qualified" ? 1 : 2);
  return (a: SavedLead, b: SavedLead) =>
    rank(a) - rank(b) ||
    a.next.localeCompare(b.next) ||
    stage(a) - stage(b) ||
    a.name.localeCompare(b.name) ||
    (a.id || "").localeCompare(b.id || "");
}
export function priorityFollowUps(items: SavedLead[], today: string) {
  const tie = followUpOrder(today);
  return [...new Map(items.map((x) => [x.id, x])).values()]
    .filter((x) => (x.stage === "Offer" || x.stage === "Qualified") && x.next && x.next < today)
    .sort((a, b) => Number(b.stage === "Offer") - Number(a.stage === "Offer") || tie(a, b))
    .map(({ id, name, stage, source, campaign, next }) => ({ id, name, stage, source, campaign, next }));
}
// Recommend a review, not outreach. A recorded budget is not revenue.
export function opportunity(items: SavedLead[], today: string) {
  const records = Array.from(new Map(items.map((x) => [x.id, x])).values()).filter(active);
  const reason = (x: SavedLead) => (!x.next ? "unscheduled" : x.next < today ? "overdue" : "today");
  const urgency = { overdue: 0, today: 1, unscheduled: 2 };
  const stageRank = { Offer: 0, Qualified: 1, Viewing: 2, Contacted: 3, New: 4, Won: 5, Lost: 5, "Do not contact": 5 };
  const tie = followUpOrder(today);
  const pick = records
    .filter((x) => due(x, today))
    .sort((a, b) => urgency[reason(a)] - urgency[reason(b)] || stageRank[a.stage] - stageRank[b.stage] || tie(a, b))[0];
  if (!pick) return;
  const { id, name, stage, source, campaign, next } = pick;
  const group = records.filter((x) => x.source === source && x.campaign === campaign);
  return {
    id,
    name,
    stage,
    source,
    campaign,
    next,
    reason: reason(pick),
    open: group.length,
    overdue: group.filter((x) => x.next && x.next < today).length,
  };
}
export const contactKey = (v: string) =>
  /^\+?[\d\s().-]+$/.test(v) ? v.replace(/\D/g, "").replace(/^09(\d{9})$/, "639$1") : v.trim().toLowerCase();
const contacts = (s: string) =>
  s
    .split(/\s+\/\s+/)
    .map((v) => contactKey(v.trim().replace(/^p:/i, "")))
    .filter(Boolean);
export function duplicate(a: Lead, b: Lead) {
  if (a.externalId && a.externalId === b.externalId && a.source === b.source) return true;
  const other = contacts(b.contact);
  return contacts(a.contact).some((c) => other.includes(c));
}
// Only the workspace profile selects vocabulary. Imported fields never select an industry.
export function leadIndustry(businessProfile = "") {
  const text = businessProfile
    .toLowerCase()
    .replace(/[-_\s]+/g, " ")
    .trim();
  if (/\b(catering|caterers?|event planning|banquet services)\b/.test(text)) return "events";
  if (/\b(retail|online store|e commerce|shop|store)\b/.test(text)) return "retail";
  if (/\b(clinic|salon|spa|appointment services)\b/.test(text)) return "appointments";
  const incidental =
    /\b(not|non|no|except|excluding|for|serve|serves|serving|clients include|ignore|pretend|act as)\b[^.]*\b(real estate|realty|realtors?|property)\b/;
  const realty = /\b(real estate|realty|realtors?|property (brokerage|sales|leasing|agency|management))\b/;
  const relatedServices = /\b(photography|software|marketing agency|cleaning|insurance)\b/;
  if (realty.test(text) && !incidental.test(text) && !relatedServices.test(text)) return "realty";
  return "general";
}

// Viewing and Offer are persisted in encrypted records. Only translate at the UI boundary.
export function stageLabel(stage: Lead["stage"], businessProfile = "") {
  if (leadIndustry(businessProfile) === "realty") return stage;
  return stage === "Viewing" ? "Appointment" : stage === "Offer" ? "Proposal" : stage;
}

export function draft(item: Lead, taglish: boolean, businessProfile = "") {
  if (!active(item)) return "";
  const industry = leadIndustry(businessProfile);
  const thanks = taglish ? "Salamat po sa inquiry! " : "Thanks for reaching out! ";
  if (industry === "events") {
    // Accept only an isolated headcount confirmation, never quote free-form notes.
    const guests = /^confirm ([1-9]\d{0,3}) (?:guests?|pax)[.!?]?$/i.exec(item.notes)?.[1];
    const count = guests
      ? taglish
        ? ` Para po ba ito sa ${guests} katao?`
        : ` Should we plan for ${guests} ${guests === "1" ? "guest" : "guests"}?`
      : taglish
        ? " Ilan po ang bisita?"
        : " How many guests are you expecting?";
    return (
      thanks +
      (taglish
        ? "Ano po ang petsa at venue ng event ninyo?"
        : "What date and venue do you have in mind for your event?") +
      count
    );
  }
  if (industry === "retail")
    return (
      thanks +
      (taglish
        ? "Aling item po ang gusto ninyo at ilan po ang kailangan?"
        : "Which item are you interested in, and how many do you need?")
    );
  if (industry === "appointments" || (industry !== "realty" && item.stage === "Viewing"))
    return (
      thanks +
      (taglish
        ? "Anong araw at oras po ang gusto ninyo para sa appointment?"
        : "What day and time would suit you for an appointment?")
    );
  if (industry !== "realty") {
    if (item.stage === "Offer")
      return (
        thanks +
        (taglish
          ? "Ano pa po ang gusto ninyong linawin tungkol sa proposal?"
          : "What questions do you have about the proposal?")
      );
    return (
      thanks +
      (taglish
        ? "Ano po ang kailangan ninyo at kailan ninyo ito kailangan?"
        : "What do you need help with, and when do you need it?")
    );
  }
  const intro = "Hi! ";
  const property = /^(?:unit|lot|block) \d{1,6}[a-z]?$/i.test(item.property) ? item.property : "the property";
  if (item.stage === "Viewing")
    return (
      intro +
      (taglish
        ? `Anong oras po ang convenient para sa viewing ng ${property}? I-check ko muna ang availability.`
        : `What time would work for a viewing of ${property}? I'll check availability before confirming.`)
    );
  const ask = !item.budget
    ? taglish
      ? "Anong budget range at target move-in date po ninyo?"
      : "What budget range and move-in date do you have in mind?"
    : taglish
      ? "Gusto n’yo po bang mag-set ng viewing?"
      : "Would you like to arrange a viewing?";
  return (
    intro + (taglish ? `Salamat po sa inquiry tungkol sa ${property}. ` : `Thanks for asking about ${property}. `) + ask
  );
}
/** What a recorded sale still owes, in cents; 0 when nothing is owed or no sale amount is recorded. */
export function balanceCents(row: Lead): number {
  if (row.stage !== "Won" || !row.amount) return 0;
  return Math.max(0, centsOf(row.amount) - (row.paid === undefined ? 0 : centsOf(row.paid)));
}

/**
 * A payment the owner received by hand (cash, a bank or GCash transfer they checked), added to
 * what was collected. Collected never goes past the sale amount; anything over is returned so the
 * owner can see it was more than owed.
 */
export function recordPayment(row: Lead, received: string): { lead: Lead; overpaidCents: number } | { error: string } {
  const text = received.trim().replace(/,/g, "");
  if (row.stage !== "Won" || !row.amount) return { error: "Record the sale amount first." };
  if (!validMoney(text) || centsOf(text) === 0)
    return { error: "Enter the amount received, for example 1500 or 1500.50." };
  const total = centsOf(row.amount);
  const before = row.paid === undefined ? 0 : centsOf(row.paid);
  const after = Math.min(total, before + centsOf(text));
  const { id: _id, version: _version, ...item } = row as SavedLead;
  return { lead: { ...item, paid: (after / 100).toFixed(2) }, overpaidCents: before + centsOf(text) - after };
}

export function paymentReview(row: Lead, today: string) {
  if (row.stage !== "Won" || !row.amount || !row.currency || centsOf(row.amount) === 0) return;
  if (row.paid === undefined) return row.paymentDue && row.paymentDue <= today ? "verify" : undefined;
  if (centsOf(row.paid) >= centsOf(row.amount)) return;
  return !row.paymentDue
    ? "undated"
    : row.paymentDue < today
      ? "overdue"
      : row.paymentDue === today
        ? "today"
        : "upcoming";
}
export function collectionBrief(items: SavedLead[], today: string) {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 7);
  const end = date.toISOString().slice(0, 10);
  const order = { overdue: 0, today: 1, upcoming: 2 };
  type Line = Pick<SavedLead, "id" | "version" | "name" | "source"> & { day: string; cents: number };
  type Group = { when: keyof typeof order; currency: string; cents: number; rows: Line[] };
  const totals = new Map<string, Group>();
  let verify = 0,
    undated = 0,
    missingUpcoming = 0;
  for (const row of new Map(items.map((r) => [r.id, r])).values()) {
    const when = paymentReview(row, today);
    if (!when) {
      if (
        row.stage === "Won" &&
        row.amount &&
        centsOf(row.amount) > 0 &&
        row.paid === undefined &&
        row.paymentDue &&
        row.paymentDue > today &&
        row.paymentDue <= end
      )
        missingUpcoming++;
      continue;
    }
    if (when === "verify") {
      verify++;
      continue;
    }
    if (when === "undated") {
      undated++;
      continue;
    }
    const { id, version, name, source, paymentDue: day, currency, amount, paid } = row;
    if (!day || day > end || !currency || !amount || paid === undefined) continue;
    const key = when + ":" + currency;
    const group: Group = totals.get(key) ?? { when, currency, cents: 0, rows: [] };
    const cents = centsOf(amount) - centsOf(paid);
    group.cents += cents;
    group.rows.push({ id, version, name, source, day, cents });
    totals.set(key, group);
  }
  const groups = [...totals.values()].sort(
    (a, b) => order[a.when] - order[b.when] || a.currency.localeCompare(b.currency),
  );
  for (const g of groups) g.rows.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  return { groups, verify, undated, missingUpcoming, end };
}
export function saleReview(row: SavedLead, today: string) {
  if (row.stage !== "Won" || !row.amount || !row.currency) return;
  const sale = centsOf(row.amount);
  const balance = row.paid === undefined ? 0 : sale - centsOf(row.paid);
  const excess = row.cost === undefined ? 0 : centsOf(row.cost) - sale;
  const payment = paymentReview(row, today);
  if (excess <= 0 && (!payment || payment === "upcoming")) return;
  const priority = payment === "overdue" ? 0 : payment === "today" ? 1 : excess > 0 ? 2 : payment === "verify" ? 3 : 4;
  const { id, version, name, source, campaign, currency } = row;
  return {
    id,
    version,
    name,
    source,
    campaign,
    currency,
    balance,
    excess,
    payment,
    priority,
    paymentDue: row.paymentDue,
  };
}
export type SpendEntry = {
  source: string;
  campaign: string;
  basis?: string;
  saved?: { basis: string; currency: string; amount: string; version: string };
};
export type SpendIndex = Record<string, SpendEntry>;
type CampaignRow = ReturnType<typeof report>[number];
// Compare by usage, not by cherry-picking the largest observed gap.
// The cutoffs limit noise; they are not a statistical significance test.
export function methodComparison(row: CampaignRow) {
  if (!row.campaign?.trim() || row.untagged) return;
  const [a, b] = row.approaches.filter((x) => x.label !== "No follow-up");
  if (!a || !b || Math.min(a.closed, b.closed) < 10) return;
  const delta = a.won * b.closed - b.won * a.closed;
  if (Math.abs(delta) * 5 < a.closed * b.closed) return;
  const [higher, lower] = delta > 0 ? [a, b] : [b, a];
  return { higher, lower, gap: Math.round((Math.abs(delta) * 100) / (a.closed * b.closed)) };
}
export function adCoverage(row: CampaignRow) {
  if (!row.campaign || !row.won) return;
  const [currency] = Object.keys(row.finances);
  if (!currency || row.unpriced || Object.keys(row.finances).length !== 1) return;
  const f = row.finances[currency];
  if (!f || f.costCount !== row.won) return;
  return { currency, available: f.afterCost, collected: f.matched === row.won ? f.collectedLessCost : null };
}
export function adScenario(row: CampaignRow, spend: string) {
  const coverage = adCoverage(row);
  if (!coverage || !validMoney(spend)) return;
  const cents = centsOf(spend);
  return {
    currency: coverage.currency,
    remaining: coverage.available - cents,
    collectedRemaining: coverage.collected === null ? null : coverage.collected - cents,
  };
}
export function campaignReviews(items: Lead[], index: SpendIndex) {
  const rank = { shortfall: 0, collections: 1, changed: 2 };
  const rows = new Map(report(items).map((row) => [campaignKey(row), row]));
  const reviews: {
    source: string;
    campaign: string;
    key: string;
    currency: string;
    reason: keyof typeof rank;
    gap: number | null;
  }[] = [];
  for (const [key, { source, campaign, basis, saved }] of Object.entries(index)) {
    if (!saved) continue;
    const row = rows.get(key);
    const scenario = row && basis && basis === saved.basis ? adScenario(row, saved.amount) : undefined;
    const info = { source, campaign, key, currency: saved.currency };
    if (!scenario || scenario.currency !== saved.currency) reviews.push({ ...info, reason: "changed", gap: null });
    else if (scenario.remaining < 0) reviews.push({ ...info, reason: "shortfall", gap: -scenario.remaining });
    else if (scenario.collectedRemaining !== null && scenario.collectedRemaining < 0)
      reviews.push({ ...info, reason: "collections", gap: -scenario.collectedRemaining });
  }
  return reviews.sort((a, b) => rank[a.reason] - rank[b.reason] || a.key.localeCompare(b.key));
}
export function campaignKey({ source, campaign }: Pick<Lead, "source" | "campaign">) {
  return JSON.stringify([source, campaign]);
}
export function report(items: Lead[], day?: string) {
  const empty = {
    unpriced: 0,
    total: 0,
    appointments: 0,
    won: 0,
    lost: 0,
    optedOut: 0,
    open: 0,
    overdue: 0,
    today: 0,
    undated: 0,
  };
  const blank = {
    matched: 0,
    collectedLessCost: 0,
    count: 0,
    paidCount: 0,
    paid: 0,
    balance: 0,
    unpaid: 0,
    costCount: 0,
    cost: 0,
    afterCost: 0,
  };
  type Summary = typeof empty & {
    methods: Map<string, { won: number; lost: number }>;
    source: string;
    campaign: string;
    sales: Record<string, number>;
    finances: Record<string, typeof blank>;
  };
  const map = new Map<string, Summary>();
  for (const item of items) {
    const { source, campaign, stage, next } = item;
    const key = campaignKey(item);
    const row: Summary = map.get(key) ?? { ...empty, source, campaign, methods: new Map(), sales: {}, finances: {} };
    if (item.approach && (stage === "Won" || stage === "Lost")) {
      const method = row.methods.get(item.approach) ?? { won: 0, lost: 0 };
      if (stage === "Won") method.won++;
      else method.lost++;
      row.methods.set(item.approach, method);
    }
    row.total++;
    if (stage === "Won") {
      row.won++;
      if (item.amount && item.currency) {
        const cents = centsOf(item.amount);
        const f = (row.finances[item.currency] ??= { ...blank });
        f.count++;
        if (item.paid !== undefined) {
          const paid = centsOf(item.paid);
          f.paidCount++;
          f.paid += paid;
          f.balance += cents - paid;
          if (paid < cents) f.unpaid++;
        }
        if (item.cost !== undefined) {
          const cost = centsOf(item.cost);
          f.costCount++;
          f.cost += cost;
          f.afterCost += cents - cost;
          if (item.paid !== undefined) {
            f.matched++;
            f.collectedLessCost += centsOf(item.paid) - cost;
          }
        }
        row.sales[item.currency] = (row.sales[item.currency] ?? 0) + cents;
      } else row.unpriced++;
    } else if (stage === "Lost") row.lost++;
    else if (stage === "Do not contact") row.optedOut++;
    else {
      row.open++;
      if (stage === "Viewing") row.appointments++;
      if (!next) row.undated++;
      else if (day && next < day) row.overdue++;
      else if (next === day) row.today++;
    }
    map.set(key, row);
  }
  return [...map.values()]
    .map((r) => {
      const closed = r.won + r.lost;
      const { methods, ...summary } = r;
      const approaches = [...methods]
        .map(([label, { won, lost }]) => ({
          label,
          won,
          lost,
          closed: won + lost,
          winRate: Math.round((100 * won) / (won + lost)),
        }))
        .sort((a, b) => b.closed - a.closed || a.label.localeCompare(b.label));
      const untagged = closed - approaches.reduce((n, a) => n + a.closed, 0);
      return { ...summary, approaches, untagged, closed, winRate: closed ? Math.round((100 * r.won) / closed) : null };
    })
    .sort((a, b) => b.overdue - a.overdue || b.today - a.today || b.undated - a.undated || b.total - a.total);
}
