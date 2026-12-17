import { stages, stageLabel, type Lead } from "./leadDesk";
type ImportRow = Omit<Lead, "stage" | "notes" | "next"> & Partial<Pick<Lead, "stage" | "notes" | "next">>;

const MAX_CHARACTERS = 1_000_000;
const MAX_COLUMNS = 200;
const MAX_LEADS = 100;

const aliases = {
  name: ["full name", "name", "lead name", "customer name", "client name", "contact name", "your name"],
  first: ["first name", "given name"],
  last: ["last name", "surname", "family name"],
  source: ["source", "lead source", "channel", "social platform", "platform"],
  campaign: ["campaign name", "campaign", "utm campaign", "ad campaign", "ad name"],
  property: [
    "interest",
    "product or service",
    "product service",
    "product",
    "product name",
    "product interest",
    "service",
    "service requested",
    "service interest",
    "requested service",
    "inquiry",
    "inquiry type",
    "request",
    "event type",
    "event or service",
    "event",
    "package",
    "item",
    "interested in",
    "property",
    "property or area",
    "property name",
    "property interest",
    "property of interest",
    "project",
    "project name",
    "listing",
    "unit",
  ],
  stage: ["stage", "lead stage", "status", "lead status"],
  notes: ["next step", "next step or preferences", "notes", "preferences"],
  next: ["follow up date", "followup date", "next follow up"],
  optOut: ["do not contact", "opt out", "opted out", "unsubscribed", "dnc"],
  budget: [
    "budget",
    "budget range",
    "price range",
    "estimated budget",
    "max budget",
    "monthly budget",
    "what is your budget",
  ],
  contact: [
    "contact",
    "contact info",
    "contact details",
    "phone email or handle",
    "social handle",
    "handle",
    "username",
  ],
  phone: [
    "phone number",
    "phone",
    "mobile number",
    "mobile",
    "contact number",
    "cell phone",
    "cellphone",
    "telephone",
    "whatsapp",
    "whatsapp number",
    "work phone number",
  ],
  email: ["email", "e mail", "email address", "e mail address", "work email"],
  externalId: ["external id", "lead id", "leadgen id", "facebook lead id", "id"],
};

function normalize(header: string) {
  return header
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Count separators in the header only. A quoted question may itself contain commas.
export function delimiter(header: string) {
  const counts = new Map([
    [",", 0],
    [";", 0],
    ["\t", 0],
  ]);
  let quoted = false;
  for (const char of header) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\r" || char === "\n")) break;
    else if (!quoted && counts.has(char)) counts.set(char, counts.get(char)! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]![0];
}

// Yield one logical record at a time, including quoted newlines and doubled quotes.
export function* records(text: string, separator: string) {
  let row: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === undefined) throw new Error("A quoted field is missing its closing quote.");
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === undefined || char === separator || char === "\n" || char === "\r") {
      if (row.length >= MAX_COLUMNS) throw new Error("Too many columns. Keep up to 200 columns.");
      row.push(value.trim());
      value = "";
      closed = false;
      if (char === separator) continue;
      if (char === "\r" && text[i + 1] === "\n") i++;
      if (row.length > 1 || row[0]) yield row;
      row = [];
    } else if (closed) {
      if (char !== " " && char !== "\t") throw new Error("Check the separator after a closing quote.");
    } else if (char === '"') {
      if (value.trim()) throw new Error("Check the quotes in your CSV. Double any quotes inside a quoted field.");
      value = "";
      quoted = true;
    } else {
      value += char;
    }
  }
}

/** Local import preview. A usable record has a name or contact method. */
export function parseLeadCsv(text: string): { rows: ImportRow[]; skipped: number } {
  if (typeof text !== "string") throw new Error("Choose a CSV or TSV text file.");
  if (text.length > MAX_CHARACTERS)
    throw new Error("File too large. Split it into files of up to 1,000,000 characters.");
  if (text.includes("\0")) throw new Error("Use a UTF-8 text CSV or TSV file.");
  const input = text.replace(/^\uFEFF/, "").replace(/^(?:[ \t]*[\r\n])+/, "");
  const hint = /^sep=([,;\t])\r?\n/i.exec(input);
  const reader = records(input.slice(hint?.[0].length ?? 0), hint?.[1] ?? delimiter(input));
  const header: string[] = reader.next().value ?? [];
  const keys = header.map(normalize);
  const columns = new Map<string, number[]>();
  for (const [field, names] of Object.entries(aliases)) {
    const indexes: number[] = [];
    for (const name of names) {
      const index = keys.indexOf(name);
      if (index < 0) continue;
      if (keys.lastIndexOf(name) !== index) throw new Error("Duplicate header. Give each lead column a distinct name.");
      indexes.push(index);
    }
    if (indexes.length) columns.set(field, indexes);
  }
  if (!["name", "first", "last", "contact", "email", "phone"].some((field) => columns.has(field))) {
    throw new Error("Missing lead headers. Include a name, phone, email or contact column in the first row.");
  }
  const facebook =
    keys.some((key) =>
      ["adset id", "ad set id", "adset name", "ad set name", "facebook lead id", "leadgen id"].includes(key),
    ) ||
    (keys.includes("ad id") && keys.includes("campaign name")) ||
    (keys.includes("form id") && keys.includes("phone number") && keys.includes("full name"));

  const rows: ImportRow[] = [];
  let skipped = 0;
  for (const row of reader) {
    if (rows.length >= MAX_LEADS || row.length > keys.length) {
      skipped++;
      continue;
    }
    const get = (field: keyof typeof aliases) => {
      const index = columns.get(field)?.find((column) => row[column]);
      return index === undefined ? "" : row[index]!;
    };
    const name = get("name") || [get("first"), get("last")].filter(Boolean).join(" ");
    const contact = [...new Set([get("contact"), get("phone"), get("email")].filter(Boolean))].join(" / ");
    if (!name && !contact) {
      skipped++;
      continue;
    }
    const status = normalize(get("stage"));
    const stopped =
      columns.get("optOut")?.some((i) => row[i] && !/^(no|false|0|n)$/i.test(row[i]!)) ||
      columns
        .get("stage")
        ?.some((i) => /^(do not contact|opted out|opt out|unsubscribed|dnc)$/.test(normalize(row[i] ?? "")));
    const stage = stopped
      ? "Do not contact"
      : status === "open" || status === "created"
        ? "New"
        : stages.find((s) => normalize(s) === status || normalize(stageLabel(s)) === status);
    if (status && !stage) {
      skipped++;
      continue;
    }
    rows.push({
      name,
      contact,
      ...(stage && { stage }),
      ...(get("notes") && { notes: get("notes") }),
      ...(get("next") && { next: get("next") }),
      source: get("source") || (facebook ? "Facebook Ads" : "Other"),
      campaign: get("campaign"),
      property: get("property"),
      budget: get("budget"),
      externalId: get("externalId"),
    });
  }
  return { rows, skipped };
}
