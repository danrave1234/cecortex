import { unpack } from "./reportArchive";
import { csv, type Table } from "./reports";

const elements = (root: Document | Element | undefined, tag: string) =>
  root ? Array.from(root.getElementsByTagNameNS("*", tag)) : [];
const text = (el: Element) =>
  elements(el, "t")
    .map((t) => t.textContent)
    .join("")
    .trim();
const relation = (el: Element) =>
  el.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
const target = (rels: Document | undefined, el: Element, base: string) => {
  const path = elements(rels, "Relationship")
    .find((r) => r.getAttribute("Id") === relation(el))
    ?.getAttribute("Target");
  if (!path) throw Error("Missing sheet or slide relationship.");
  return path.startsWith("/") ? path.slice(1) : base + "/" + path;
};
export async function readReport(file: File): Promise<Table[]> {
  if (file.size > 5_000_000 || !file.size) throw Error("Choose a nonempty file up to 5 MB.");
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "csv") return [csv(await file.text())];
  if (!ext || !["xlsx", "docx", "pptx"].includes(ext)) throw Error("Choose XLSX, CSV, DOCX or PPTX.");
  const parts = await unpack(await file.arrayBuffer());
  const result: Table[] = [];
  let cells = 0,
    chars = 0;
  function value(s: string) {
    chars += s.length;
    if (++cells > 60000 || chars > 2000000 || s.length > 4096) throw Error("Too much cell text. Use a smaller table.");
    return s;
  }
  if (ext === "xlsx") {
    const book = parts.get("xl/workbook.xml");
    if (/^(1|true)$/i.test(elements(book, "workbookPr")[0]?.getAttribute("date1904") ?? ""))
      throw Error("Convert 1904 workbook dates to ISO text.");
    const shared = elements(parts.get("xl/sharedStrings.xml"), "si").map(text);
    for (const sheet of elements(book, "sheet")) {
      const name = sheet.getAttribute("name") ?? "Sheet";
      const doc = parts.get(target(parts.get("xl/_rels/workbook.xml.rels"), sheet, "xl"));
      const rows: string[][] = [],
        refs: number[] = [];
      for (const row of elements(doc, "row")) {
        const data: string[] = [];
        for (const cell of elements(row, "c")) {
          const col = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
          const i = col ? [...col].reduce((a, b) => a * 26 + b.charCodeAt(0) - 64, 0) - 1 : data.length;
          if (i >= 200 || data[i] !== undefined) throw Error("Invalid column or more than 200 columns.");
          const raw = elements(cell, "v")[0]?.textContent ?? "";
          const type = cell.getAttribute("t");
          data[i] = value(type === "s" ? (shared[Number(raw)] ?? "") : type === "inlineStr" ? text(cell) : raw);
        }
        if (!data.some(Boolean)) continue;
        if (rows.length >= 1001) throw Error("Use up to 1,000 data rows per sheet.");
        rows.push(Array.from(data, (v) => v ?? ""));
        refs.push(Number(row.getAttribute("r")) || rows.length);
      }
      if (rows.length) result.push({ name, rows, refs });
    }
  } else {
    const docs =
      ext === "docx"
        ? [parts.get("word/document.xml")]
        : elements(parts.get("ppt/presentation.xml"), "sldId").map((el) =>
            parts.get(target(parts.get("ppt/_rels/presentation.xml.rels"), el, "ppt")),
          );
    docs.forEach((doc, i) => {
      if (!doc) return;
      const name = ext === "docx" ? "Document" : "Slide " + (i + 1);
      const paragraphs = elements(doc, "p").map(text).filter(Boolean);
      if (paragraphs.length)
        result.push({
          name,
          text: paragraphs.map((p, j) => "¶" + (j + 1) + " " + value(p)).join("\n"),
          rows: [],
          refs: [],
        });
      elements(doc, "tbl").forEach((tbl, n) => {
        const rows = elements(tbl, "tr").map((tr) => elements(tr, "tc").map((c) => value(text(c))));
        if (rows.length > 1001 || rows.some((r) => r.length > 200)) throw Error("Use a smaller table.");
        if (rows.length) result.push({ name: name + " · table " + (n + 1), rows, refs: rows.map((_, j) => j + 1) });
      });
    });
  }
  if (!result.length) throw Error("No readable text or table found.");
  return result;
}
