// A minimal .xlsx writer, no dependencies: one or more sheets of rows (strings, numbers and
// formulas), styles (a header row, Workstub's green, hours, money, dates and times), column
// widths, a frozen top, and a filter. Opens in Excel,
// Google Sheets, Numbers and LibreOffice. Built on Office Open XML: a zip of a few XML files.
import { crc32, deflateRawSync } from "node:zlib";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
const col = (i) => { let s = ""; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

// Styles, by name (STYLE_ID): plain text; header (bold, a rule under it); hours (0.00); money
// (#,##0.00); total (bold money); bold; and for a styled table: brand / brandRight (white bold
// on Workstub's green #20583d), title, label (grey), date (yyyy-mm-dd), time (hh:mm), and the
// total row's totalLabel, totalHours, totalMoney, totalBlank (bold on a light green, a green rule
// above).
const GREEN = "FF20583D", TINT = "FFEEF3F0", GREY = "FF6A6A64";
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="0.00"/><numFmt numFmtId="165" formatCode="#,##0.00"/><numFmt numFmtId="166" formatCode="yyyy-mm-dd"/><numFmt numFmtId="167" formatCode="hh:mm"/></numFmts>
<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="${GREEN}"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="${GREY}"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="${GREEN}"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="${TINT}"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="3"><border/><border><bottom style="thin"/></border><border><top style="thin"><color rgb="${GREEN}"/></top></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="16">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>
<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="0" fillId="3" borderId="2" xfId="0" applyFill="1" applyBorder="1"/>
</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const STYLE_ID = { header: 1, hours: 2, money: 3, total: 4, bold: 5, brand: 6, brandRight: 7, title: 8, label: 9, date: 10, time: 11, totalLabel: 12, totalHours: 13, totalMoney: 14, totalBlank: 15 };

// A day (YYYY-MM-DD) as a spreadsheet date number; a time of day (HH:MM) as its fraction of a day.
export const excelDate = (d) => (Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 864e5;
export const excelTime = (hm) => { const [h, m] = String(hm).split(":").map(Number); return (h * 60 + m) / 1440; };

// A cell is a string, a number, null, or { v, style, f } with style one of STYLE_ID's names and f a
// formula (v: its value, shown until the sheet is recalculated).
function cell(c, r, i) {
  if (c == null || c === "") return "";
  const { v, style, f } = typeof c === "object" ? c : { v: c };
  const s = style ? ` s="${STYLE_ID[style]}"` : "";
  const ref = col(i) + (r + 1);
  if (f) return `<c r="${ref}"${s}><f>${esc(f)}</f>${typeof v === "number" && Number.isFinite(v) ? `<v>${v}</v>` : ""}</c>`;
  if (v == null || v === "") return `<c r="${ref}"${s}/>`;
  return typeof v === "number" && Number.isFinite(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

// freeze: rows kept in view above the scrolling part (default: the header row, when header).
// autoFilter: a range like "A6:I11". heights: { rowNumber: points }.
function sheetXml({ rows, widths = [], header = true, freeze = header ? 1 : 0, autoFilter, heights = {} }) {
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const data = rows.map((row, r) => `<row r="${r + 1}"${heights[r + 1] ? ` ht="${heights[r + 1]}" customHeight="1"` : ""}>${row.map((c, i) => cell(r === 0 && header && typeof c !== "object" ? { v: c, style: "header" } : c, r, i)).join("")}</row>`).join("");
  const pane = freeze ? `<sheetViews><sheetView workbookViewId="0"${header ? "" : ` showGridLines="0"`}><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}${cols}<sheetData>${data}</sheetData>${autoFilter ? `<autoFilter ref="${autoFilter}"/>` : ""}</worksheet>`;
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

// sheets: [{ name, rows, widths?, header? }]; proof: the Workstub proof line (site/seal.js);
// comment: the zip's comment (keep it short: see PROOF_FIELD).
export function xlsx(sheets, { proof, comment } = {}) {
  const name = (s) => esc(String(s.name).replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  return zip([
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${name(s)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ], { proof, comment });
}
