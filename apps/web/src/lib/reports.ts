import { delimiter, records } from "./leadCsv";
import { isValidCalendarTime } from "./connections/calendarTime";

export type Table = { name: string; rows: string[][]; refs: number[]; text?: string };
export type Balance = { due: string; currency: string; cents: number };
type Action = Balance & { id: string; name: string; ref: number };
export type Analysis = { summary: string; actions: Action[]; open: Action[]; warnings: string[]; sales: string[] };

export function csv(text: string): Table {
  if (text.length > 1_000_000 || text.includes("\0")) throw Error("Use UTF-8 CSV up to one million characters.");
  const data = text.replace(/^\uFEFF/, "").trimStart();
  const rows: string[][] = [];
  for (const row of records(data, delimiter(data))) {
    if (rows.length >= 1001) throw Error("Use up to 1,000 data rows.");
    rows.push(row);
  }
  return { name: "CSV", rows, refs: rows.map((_, i) => i + 1) };
}

const names = {
  id: /^(invoice|booking|retainer|contract|order|bill|reservation)( id| number| no)?$|^id$/,
  name: /^(customer|client|tenant|guest|company|account|name)( name)?$/,
  due: /^(due|due date|payment due|payment due date|deadline)$/,
  total: /^(amount|total|gross|invoice amount|invoice total|total amount|sales|revenue|fee|price)$/,
  paid: /^(paid|paid amount|amount paid|payments?|received|deposit|collected)$/,
  status: /^(payment status|status|invoice status)$/,
  currency: /^(currency|ccy|currency code)$/,
  sale: /^(sale date|sales date|booking date|invoice date|date|order date)$/,
  cost: /^(cost|total cost|cogs|cost of goods sold)$/,
};
export type Mapping = Record<keyof typeof names, number>;
export function columns(header: string[]): Mapping {
  return Object.fromEntries(
    Object.entries(names).map(([k, re]) => [
      k,
      header.findIndex((h) =>
        re.test(
          h
            .toLowerCase()
            .replace(/[^a-z]+/g, " ")
            .trim(),
        ),
      ),
    ]),
  ) as Mapping;
}
export function missing(map: Mapping) {
  const fields = (["id", "name", "due", "total"] as const).filter((k) => map[k] < 0);
  return [...fields, ...(map.status < 0 && map.paid < 0 ? ["paid amount or status"] : [])];
}
export const validDay = (value: unknown): value is string => isValidCalendarTime(value) && value.length === 10;
function date(text: string, format: string) {
  if (validDay(text)) return text;
  if (/^\d{5}$/.test(text)) return new Date((Number(text) - 25569) * 86400000).toISOString().slice(0, 10);
  const m = /^(\d\d?)[/-](\d\d?)[/-](\d{4})$/.exec(text);
  if (!m) return "";
  const [month, day] = format === "MDY" ? [m[1]!, m[2]!] : [m[2]!, m[1]!];
  const iso = m[3] + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0");
  return validDay(iso) ? iso : "";
}
function amount(text: string) {
  const value = text.replace(/^[₱$€£]\s*/, "");
  if (!/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(value)) return NaN;
  const n = Math.round(Number(value.replaceAll(",", "")) * 100);
  return n < 1e12 ? n : NaN;
}
export const money = (n: number) => (n / 100).toFixed(2);
export function totals(items: Balance[], day: string) {
  const sums = new Map<string, number>();
  let count = 0;
  for (const item of items)
    if (item.due < day) {
      count++;
      sums.set(item.currency, (sums.get(item.currency) ?? 0) + item.cents);
    }
  return count
    ? count + " overdue · " + Array.from(sums, ([c, n]) => c + " " + money(n)).join(" · ")
    : "No overdue balances in accepted rows";
}
export const snapshot = (r: Analysis) => r.open.map(({ due, currency, cents }) => ({ due, currency, cents }));

export function analyse(table: Table, map: Mapping, asOf: string, fallback: string, format: string): Analysis {
  if (missing(map).length || !validDay(asOf) || !/^[A-Z]{3}$/.test(fallback))
    throw Error("Check the mapping, currency and date.");
  const used = Object.values(map).filter((i) => i >= 0);
  if (new Set(used).size !== used.length) throw Error("Choose a different column for each field.");
  const open: Action[] = [],
    warnings: string[] = [],
    sales: string[] = [];
  // Never chase an old open balance if another row for the same invoice
  // records a different payment, status, due date or currency.
  const versions = new Map<string, string>(),
    conflicts = new Set<string>();
  for (const row of table.rows.slice(1)) {
    const id = row[map.id]?.trim().toLowerCase();
    if (!id) continue;
    const version = JSON.stringify(
      [map.total, map.paid, map.currency, map.status, map.due, map.sale, map.cost].map(
        (index) => row[index]?.trim().toLowerCase() ?? "",
      ),
    );
    if (versions.has(id) && versions.get(id) !== version) conflicts.add(id);
    versions.set(id, version);
  }
  const seen = new Set<string>();
  const monthly = new Map<string, { sum: number; cost: number }>();
  for (let i = 1; i < table.rows.length; i++) {
    const row = table.rows[i]!,
      ref = table.refs[i]!;
    const get = (k: keyof Mapping) => row[map[k]]?.trim() ?? "";
    const id = get("id"),
      name = get("name"),
      status = get("status").toLowerCase();
    const skip = (why: string) => warnings.push("Row " + ref + " · " + why);
    if (!row.some(Boolean)) continue;
    if ([id, name].some((v) => /^(?:grand\s+)?(?:sub\s*)?totals?\b/i.test(v))) {
      skip("Total row");
      continue;
    }
    if (!id || !name || row.length > table.rows[0]!.length) {
      skip("Check ID, customer or row width");
      continue;
    }
    const key = id.toLowerCase();
    if (conflicts.has(key)) {
      skip("Conflicting invoice versions excluded");
      continue;
    }
    if (seen.has(key)) {
      skip("Duplicate ID, first row used");
      continue;
    }
    seen.add(key);
    if (/^(cancelled|canceled|void|voided|refunded)$/.test(status)) {
      skip("Cancelled or void");
      continue;
    }
    const currency = (get("currency") || fallback).toUpperCase();
    const total = amount(get("total")),
      due = date(get("due"), format);
    const settled = /^(paid|settled|fully paid|complete|paid in full)$/.test(status);
    const paid = settled
      ? total
      : get("paid")
        ? amount(get("paid"))
        : /^(open|unpaid|pending|overdue|outstanding|due)$/.test(status)
          ? 0
          : NaN;
    if (
      !/^[A-Z]{3}$/.test(currency) ||
      !(total > 0) ||
      !Number.isFinite(paid) ||
      paid > total ||
      (!settled &&
        status &&
        !/^(open|unpaid|pending|overdue|outstanding|due|partial|partially paid|partial payment)$/.test(status)) ||
      (/^partial/.test(status) && (!paid || paid >= total))
    ) {
      skip("Check currency, amount or payment");
      continue;
    }
    if (total > paid && !due) {
      skip("Check due date");
      continue;
    }
    const sale = date(get("sale"), format);
    if (sale && sale > asOf) {
      skip("Future sale");
      continue;
    }
    if (total > paid) open.push({ id, name, ref, due, currency, cents: total - paid });
    if (sale) {
      const month = currency + " " + sale.slice(0, 7);
      const m = monthly.get(month) ?? { sum: 0, cost: 0 };
      m.sum += total;
      m.cost += amount(get("cost"));
      monthly.set(month, m);
    } else if (map.sale >= 0) skip("Excluded from sales trend only, check sale date");
  }
  const previous = new Map<string, number>();
  for (const [month, { sum, cost }] of [...monthly].sort()) {
    const c = month.slice(0, 3),
      prior = previous.get(c);
    sales.push(
      month +
        " · sales " +
        money(sum) +
        (prior ? " · " + ((sum / prior - 1) * 100).toFixed(1) + "% vs previous listed month" : "") +
        (Number.isFinite(cost) ? " · gross margin " + (((sum - cost) / sum) * 100).toFixed(2) + "%" : ""),
    );
    previous.set(c, sum);
  }
  open.sort((a, b) => a.due.localeCompare(b.due));
  return { open, actions: open.filter((a) => a.due < asOf), summary: totals(open, asOf), warnings, sales };
}
