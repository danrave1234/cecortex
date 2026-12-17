import { pack } from "./reportArchive";
import { money, type Analysis } from "./reports";

const xml = (s: string) =>
  s
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pkg = "http://schemas.openxmlformats.org/package/2006";
const ns = "http://schemas.openxmlformats.org/";
const mime = "application/vnd.openxmlformats-officedocument.";
function links(...items: [string, string][]) {
  return (
    `<Relationships xmlns="${pkg}/relationships">` +
    items.map(([type, path], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${path}"/>`).join("") +
    "</Relationships>"
  );
}
export type Format = "xlsx" | "docx" | "pptx";
export function exportReport(ext: Format, r: Analysis, source: string, asOf: string) {
  const files: Record<string, string> = {},
    types: string[] = [];
  const part = (path: string, type: string, content: string) => {
    files[path] = content;
    types.push(`<Override PartName="/${path}" ContentType="${mime}${type}+xml"/>`);
  };
  const intro = [
    "Collections review",
    source + " · As of " + asOf,
    r.summary,
    r.warnings.length + " row flags · Verify payments before contacting customers.",
  ];
  const follow = r.actions.map(
    (a) => a.name + " · " + a.id + " · " + a.currency + " " + money(a.cents) + " · due " + a.due + " · row " + a.ref,
  );
  const data = [
    ["Invoice", "Customer", "Due date", "Currency", "Outstanding", "Source row", "Next step"],
    ...r.actions.map((a) => [a.id, a.name, a.due, a.currency, a.cents / 100, a.ref, "Verify payment, then follow up"]),
  ];
  if (ext === "xlsx") {
    files["_rels/.rels"] = links(["officeDocument", "xl/workbook.xml"]);
    const sheets = ["Actions", "Review"];
    const x = ns + "spreadsheetml/2006/main";
    part(
      "xl/workbook.xml",
      "spreadsheetml.sheet.main",
      `<workbook xmlns="${x}" xmlns:r="${rel}"><sheets>${sheets.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    );
    files["xl/_rels/workbook.xml.rels"] = links(
      ["worksheet", "worksheets/sheet1.xml"],
      ["worksheet", "worksheets/sheet2.xml"],
    );
    [data, [...intro, ...r.sales, ...r.warnings].map((s) => [s])].forEach((rows, i) => {
      const body = rows
        .map(
          (row, n) =>
            `<row r="${n + 1}">` +
            row
              .map((v, j) => {
                const ref = String.fromCharCode(65 + j) + (n + 1);
                if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
                const safe = /^[\s\uFEFF]*[=+@-]/.test(v) ? "'" + v : v;
                return `<c r="${ref}" t="inlineStr"><is><t>${xml(safe)}</t></is></c>`;
              })
              .join("") +
            "</row>",
        )
        .join("");
      part(
        "xl/worksheets/sheet" + (i + 1) + ".xml",
        "spreadsheetml.worksheet",
        `<worksheet xmlns="${x}"><cols><col min="1" max="7" width="${i ? 90 : 25}" customWidth="1"/></cols><sheetData>${body}</sheetData></worksheet>`,
      );
    });
  } else if (ext === "docx") {
    files["_rels/.rels"] = links(["officeDocument", "word/document.xml"]);
    const paragraph = (s: string, big = false) =>
      `<w:p><w:r><w:rPr><w:color w:val="${big ? "146555" : "17231F"}"/><w:sz w:val="${big ? 34 : 22}"/></w:rPr><w:t>${xml(s)}</w:t></w:r></w:p>`;
    const section = (title: string, lines: string[]) =>
      lines.length ? paragraph(title, true) + lines.map((s) => paragraph(s)).join("") : "";
    part(
      "word/document.xml",
      "wordprocessingml.document.main",
      `<w:document xmlns:w="${ns}wordprocessingml/2006/main"><w:body>${intro.map((s, i) => paragraph(s, !i)).join("")}${section("Payment follow-ups", follow)}${section("Monthly sales", r.sales)}${section("Rows to check", r.warnings)}<w:sectPr/></w:body></w:document>`,
    );
  } else {
    const slides = [intro];
    const group = (title: string, items: string[]) => {
      for (let i = 0; i < Math.min(20, items.length); i += 4) slides.push([title, ...items.slice(i, i + 4)]);
    };
    group("Earliest balances · first 20", follow);
    group("Monthly sales · first 20", r.sales);
    const p = ns + "presentationml/2006/main",
      a = ns + "drawingml/2006/main";
    const attrs = `xmlns:p="${p}" xmlns:a="${a}" xmlns:r="${rel}"`;
    const tree = (body = "") =>
      `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${body}</p:spTree></p:cSld>`;
    files["_rels/.rels"] = links(["officeDocument", "ppt/presentation.xml"]);
    files["ppt/_rels/presentation.xml.rels"] = links(
      ["slideMaster", "slideMasters/slideMaster1.xml"],
      ...slides.map((_, i): [string, string] => ["slide", "slides/slide" + (i + 1) + ".xml"]),
    );
    part(
      "ppt/presentation.xml",
      "presentationml.presentation.main",
      `<p:presentation ${attrs}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    );
    part(
      "ppt/slideMasters/slideMaster1.xml",
      "presentationml.slideMaster",
      `<p:sldMaster ${attrs}>${tree()}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    );
    files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = links(
      ["slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["theme", "../theme/theme1.xml"],
    );
    const colors = [
      "dk1",
      "lt1",
      "dk2",
      "lt2",
      "accent1",
      "accent2",
      "accent3",
      "accent4",
      "accent5",
      "accent6",
      "hlink",
      "folHlink",
    ];
    const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
    const font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>';
    part(
      "ppt/theme/theme1.xml",
      "theme",
      `<a:theme xmlns:a="${a}" name="Review"><a:themeElements><a:clrScheme name="Review">${colors.map((k) => `<a:${k}><a:srgbClr val="${k.startsWith("lt") ? "FFFFFF" : k.startsWith("dk") ? "142421" : "156653"}"/></a:${k}>`).join("")}</a:clrScheme><a:fontScheme name="Review"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Review"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${("<a:ln>" + solid + "</a:ln>").repeat(3)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    );
    part(
      "ppt/slideLayouts/slideLayout1.xml",
      "presentationml.slideLayout",
      `<p:sldLayout ${attrs} type="blank">${tree()}</p:sldLayout>`,
    );
    files["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = links(["slideMaster", "../slideMasters/slideMaster1.xml"]);
    slides.forEach((lines, i) => {
      const boxes = lines
        .map(
          (line, j) =>
            `<p:sp><p:nvSpPr><p:cNvPr id="${j + 2}" name="Line ${j + 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="660000" y="${420000 + j * 1210000}"/><a:ext cx="10800000" cy="1150000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr sz="${j ? 1800 : 3200}" b="${j ? 0 : 1}"><a:solidFill><a:srgbClr val="${j ? "142421" : "156653"}"/></a:solidFill></a:rPr><a:t>${xml(line)}</a:t></a:r></a:p></p:txBody></p:sp>`,
        )
        .join("");
      part("ppt/slides/slide" + (i + 1) + ".xml", "presentationml.slide", `<p:sld ${attrs}>${tree(boxes)}</p:sld>`);
      files["ppt/slides/_rels/slide" + (i + 1) + ".xml.rels"] = links([
        "slideLayout",
        "../slideLayouts/slideLayout1.xml",
      ]);
    });
  }
  files["[Content_Types].xml"] =
    `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.join("")}</Types>`;
  return new Blob(pack(files), {
    type:
      mime +
      { xlsx: "spreadsheetml.sheet", docx: "wordprocessingml.document", pptx: "presentationml.presentation" }[ext],
  });
}
