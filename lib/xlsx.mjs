// A minimal .xlsx writer, no dependencies: one or more sheets of rows (strings, numbers and
// formulas), named styles (Workstub's green, hours, money in a currency, dates, times, wrapped
// text, light stripes), column widths, merged cells, a frozen top, a filter and print settings.
// Opens in Excel, Google Sheets, Numbers and LibreOffice. Built on Office Open XML: a zip of a
// few XML files.
import { crc32, deflateRawSync } from "node:zlib";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
const col = (i) => { let s = ""; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

// Styles by name: [number format, font, fill, border, alignment]. Each data style (DATA) also
// comes as "<name>Stripe", on a light fill, for every other row of a table.
const GREEN = "FF20583D", TINT = "FFEEF3F0", STRIPE = "FFF5F7F5", GREY = "FF6A6A64", HAIR = "FFDDDCD5";
const FONTS = {
  normal: `<sz val="11"/><name val="Calibri"/>`, bold: `<b/><sz val="11"/><name val="Calibri"/>`, white: `<b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/>`,
  band: `<b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/>`, grey: `<sz val="11"/><color rgb="${GREY}"/><name val="Calibri"/>`,
  mono: `<sz val="10"/><color rgb="${GREY}"/><name val="Consolas"/>`, link: `<u/><sz val="11"/><color rgb="${GREEN}"/><name val="Calibri"/>`,
};
const FILLS = { none: `<patternFill patternType="none"/>`, gray125: `<patternFill patternType="gray125"/>`, green: GREEN, tint: TINT, stripe: STRIPE };
const BORDERS = { none: "", rule: `<bottom style="thin"><color rgb="${HAIR}"/></bottom>`, total: `<top style="thin"><color rgb="${GREEN}"/></top>` };
const STYLE = {
  text: [0, "normal"], header: [0, "bold", "none", "rule"], bold: [0, "bold"], label: [0, "grey"], link: [0, "link"],
  hours: ["0.00", "normal"], money: ["money", "normal"],
  band: [0, "band", "green", "none", `vertical="center"`], bandRight: [0, "white", "green", "none", `horizontal="right" vertical="center"`],
  brand: [0, "white", "green", "none", `vertical="center" wrapText="1"`], brandRight: [0, "white", "green", "none", `horizontal="right" vertical="center" wrapText="1"`],
  totalLabel: [0, "bold", "tint", "total"], totalHours: ["0.00", "bold", "tint", "total"], totalMoney: ["money", "bold", "tint", "total"], totalBlank: [0, "normal", "tint", "total"],
};
const DATA = {
  cell: [0, "normal"], muted: [0, "grey"], mono: [0, "mono"], wrap: [0, "normal", "none", "none", `wrapText="1"`], date: ["yyyy-mm-dd", "normal", "none", "none", `horizontal="left"`],
  time: ["hh:mm", "normal", "none", "none", `horizontal="center"`], num: ["0.00", "normal"], cash: ["money", "normal"],
};
for (const [name, [fmt, font, , border = "none", align = ""]] of Object.entries(DATA)) {
  const top = `vertical="top"${align ? ` ${align}` : ""}`;
  STYLE[name] = [fmt, font, "none", border, top];
  STYLE[`${name}Stripe`] = [fmt, font, "stripe", border, top];
}
const NAMES = Object.keys(STYLE);
const STYLE_ID = Object.fromEntries(NAMES.map((n, i) => [n, i + 1])); // 0 is the default

// Money in the document's currency: 1,234.50 [$CAD] reads "1,234.50 CAD" in every app, with the
// reader's own separators. Unknown codes get plain #,##0.00.
const moneyFormat = (currency) => (/^[A-Z]{3}$/.test(currency || "") ? `#,##0.00 [$${currency}]` : "#,##0.00");
function stylesXml(currency) {
  const codes = [...new Set(NAMES.map((n) => STYLE[n][0]).filter((f) => f !== 0).map((f) => (f === "money" ? moneyFormat(currency) : f)))];
  const fmtId = (f) => (f === 0 ? 0 : 164 + codes.indexOf(f === "money" ? moneyFormat(currency) : f));
  const fonts = Object.keys(FONTS), fills = Object.keys(FILLS), borders = Object.keys(BORDERS);
  const xf = (fmt, font, fill = "none", border = "none", align = "") => {
    const [fo, fi, bo, nf] = [fonts.indexOf(font), fills.indexOf(fill), borders.indexOf(border), fmtId(fmt)];
    return `<xf numFmtId="${nf}" fontId="${fo}" fillId="${fi}" borderId="${bo}" xfId="0"${nf ? ` applyNumberFormat="1"` : ""}${fo ? ` applyFont="1"` : ""}${fi ? ` applyFill="1"` : ""}${bo ? ` applyBorder="1"` : ""}${align ? ` applyAlignment="1"><alignment ${align}/></xf>` : "/>"}`;
  };
  const fill = (f) => `<fill>${f.startsWith("<") ? f : `<patternFill patternType="solid"><fgColor rgb="${f}"/><bgColor indexed="64"/></patternFill>`}</fill>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="${codes.length}">${codes.map((c, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(c)}"/>`).join("")}</numFmts>
<fonts count="${fonts.length}">${fonts.map((f) => `<font>${FONTS[f]}</font>`).join("")}</fonts>
<fills count="${fills.length}">${fills.map((f) => fill(FILLS[f])).join("")}</fills>
<borders count="${borders.length}">${borders.map((b) => `<border><left/><right/>${BORDERS[b].startsWith("<top") ? BORDERS[b] : "<top/>"}${BORDERS[b].startsWith("<bottom") ? BORDERS[b] : "<bottom/>"}<diagonal/></border>`).join("")}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${NAMES.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${NAMES.map((n) => xf(...STYLE[n])).join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

// A day (YYYY-MM-DD) as a spreadsheet date number; a time of day (HH:MM) as its fraction of a day.
export const excelDate = (d) => (Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 864e5;
export const excelTime = (hm) => { const [h, m] = String(hm).split(":").map(Number); return (h * 60 + m) / 1440; };

// A cell is a string, a number, null, or { v, style, f } with style one of STYLE's names and f a
// formula (v: its value, number or text, shown by apps that don't compute).
function cell(c, r, i) {
  if (c == null || c === "") return "";
  const { v, style, f } = typeof c === "object" ? c : { v: c };
  const s = style ? ` s="${STYLE_ID[style]}"` : "";
  const ref = col(i) + (r + 1);
  if (f) return typeof v === "string" ? `<c r="${ref}"${s} t="str"><f>${esc(f)}</f><v>${esc(v)}</v></c>` : `<c r="${ref}"${s}><f>${esc(f)}</f>${typeof v === "number" && Number.isFinite(v) ? `<v>${v}</v>` : ""}</c>`;
  if (v == null || v === "") return `<c r="${ref}"${s}/>`;
  return typeof v === "number" && Number.isFinite(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

// freeze: rows kept in view above the scrolling part (default: the header row, when header).
// autoFilter: a range like "A6:I11". heights: { rowNumber: points }. merge: ranges like "A1:D1".
// print: { landscape, footer } fits the sheet to one page wide (as many tall as it takes); footer
// is the text left of "page / pages" at the foot of each page. printTitles: the row repeated at
// the top of each printed page (lib: see xlsx's definedNames).
const qname = (s) => `'${s.replaceAll("'", "''")}'`;
function sheetXml({ rows, widths = [], header = true, freeze = header ? 1 : 0, autoFilter, heights = {}, merge = [], print }) {
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const data = rows.map((row, r) => `<row r="${r + 1}"${heights[r + 1] ? ` ht="${heights[r + 1]}" customHeight="1"` : ""}>${row.map((c, i) => cell(r === 0 && header && typeof c !== "object" ? { v: c, style: "header" } : c, r, i)).join("")}</row>`).join("");
  const view = `<sheetView workbookViewId="0"${header ? "" : ` showGridLines="0"`}${freeze ? `><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freeze + 1}" sqref="A${freeze + 1}"/></sheetView>` : "/>"}`;
  const width = Math.max(1, widths.length, ...rows.map((r) => r.length));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `${print ? `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` : ""}<dimension ref="A1:${col(width - 1)}${Math.max(1, rows.length)}"/><sheetViews>${view}</sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${data}</sheetData>`
    + `${autoFilter ? `<autoFilter ref="${autoFilter}"/>` : ""}${merge.length ? `<mergeCells count="${merge.length}">${merge.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : ""}`
    + `${print ? `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="${print.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>${esc(`&L${(print.footer || "").replaceAll("&", "&&")}&R&P / &N`)}</oddFooter></headerFooter>` : ""}</worksheet>`;
}

// The proof (one ASCII line, ~12 KB) goes in an extra field of the first entry's local header
// (ID 0x5753, "WS"): readers skip extra fields they don't know, and no CRC covers them, so the line
// can be signed in place. Not the zip's comment: LibreOffice looks for the zip's end in its last
// 534 bytes only, and can't open a file with a longer comment (older timesheets).
const PROOF_FIELD = 0x5753;
function zip(files, { comment = "", proof = "" } = {}) {
  const parts = [], central = [];
  let offset = 0;
  const line = Buffer.from(proof, "latin1");
  if (line.length > 65531) throw new Error("xlsx: proof too long");
  for (const [i, [name, text]] of files.entries()) {
    const raw = Buffer.from(text), body = deflateRawSync(raw), n = Buffer.from(name), crc = crc32(raw);
    const extra = i === 0 && line.length ? Buffer.concat([Buffer.from([PROOF_FIELD & 255, PROOF_FIELD >> 8, line.length & 255, line.length >> 8]), line]) : Buffer.alloc(0);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(0x00210000, 10); head.writeUInt32LE(crc, 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26); head.writeUInt16LE(extra.length, 28);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(0x00210000, 12); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    parts.push(head, n, extra, body); central.push(dir, n);
    offset += 30 + n.length + extra.length + body.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  const note = Buffer.from(comment, "latin1");
  if (note.length > 65535) throw new Error("xlsx: comment too long");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(note.length, 20);
  return Buffer.concat([...parts, ...central, end, note]);
}

// sheets: [{ name, rows, widths?, header?, freeze?, autoFilter?, heights?, merge?, print?, printTitles? }]
// (printTitles: a row number); currency: the money format's; proof: the Workstub proof line
// (site/seal.js); comment: the zip's comment (keep it short: see PROOF_FIELD).
export function xlsx(sheets, { currency, proof, comment } = {}) {
  const names = sheets.map((s) => String(s.name).replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  const defined = sheets.flatMap((s, i) => [
    ...(s.printTitles ? [`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${esc(`${qname(names[i])}!$${s.printTitles}:$${s.printTitles}`)}</definedName>`] : []),
    ...(s.autoFilter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(`${qname(names[i])}!${s.autoFilter.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}`)}</definedName>`] : []),
  ]);
  return zip([
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${defined.length ? `<definedNames>${defined.join("")}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", stylesXml(currency)],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ], { proof, comment });
}
