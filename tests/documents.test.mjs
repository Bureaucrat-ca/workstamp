// The three documents as a client reads them (pdftotext, the xlsx's XML) and as they are built:
// a standard invoice, a styled timesheet with formulas, a work report with a page of numbers and
// charts drawn as vectors. The report's numbers are lib/stats.mjs's.
process.env.TZ = "America/Toronto";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync, inflateSync } from "node:zlib";
import { makeDoc } from "../lib/paperwork.mjs";
import { rowOf, stats } from "../lib/stats.mjs";
import { xlsx } from "../lib/xlsx.mjs";
import { checkSeal, seal, sealLine } from "../site/seal.js";
import { unzipText } from "./unzip.mjs";

const dir = mkdtempSync(join(tmpdir(), "ws-docs-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const pdfText = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return execFileSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" }).replace(/[\s  ]+/g, " "); };
const pages = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return Number(/Pages:\s+(\d+)/.exec(execFileSync("pdfinfo", [f], { encoding: "utf8" }))[1]); };
// Every content stream, inflated: what the pages draw.
const drawn = (buf) => { const out = []; const s = buf.toString("latin1"); for (const m of s.matchAll(/stream\n/g)) { const start = m.index + 7, end = s.indexOf("\nendstream", start); try { out.push(inflateSync(buf.subarray(start, end)).toString("latin1")); } catch {} } return out.join("\n"); };

const period = { from: new Date("2026-12-01T00:00:00").toISOString(), until: new Date("2027-01-01T00:00:00").toISOString() };
const now = new Date("2027-01-04T12:00:00");
const entry = (n, date, hours, description, extra = {}) => ({
  key: `s${n}|${date}`, kind: "recorded", date, start: `${date}T14:${10 + n}:00.000Z`, end: `${date}T16:4${n}:00.000Z`, session: `s${n}`, short: `s_00000${n}`, agent: "claude-code",
  recorded: hours - 0.1, hours, description, billable: true, edited: [], files: 3, head: "a".repeat(64), ...extra,
});
const list = [
  entry(1, "2026-12-08", 3.5, "Checkout: retries no longer charge twice\nAdded an idempotency key to the payment call."),
  entry(2, "2026-12-09", 4, "Moved invoices to the new billing API"),
  entry(3, "2026-12-09", 1.25, "Fixed the CSV export's dates"),
  entry(4, "2026-12-11", 0.5, "Looked into flaky test", { billable: false }),
  { key: "m_1", kind: "manual", date: "2026-12-14", start: "2026-12-14T00:00:00", recorded: null, hours: 1, description: "Planning call with the team", billable: true, edited: [] },
];
const me = { from: "Lena Ortiz Consulting", email: "lena@example.com", phone: "+1 613 555 0100", address: "12 Rue Example\nGatineau QC J8X 1A1", currency: "CAD", dueDays: 15,
  taxIds: [{ name: "GST/HST", number: "123456789 RT0001" }, { name: "QST", number: "1234567890 TQ0001" }], taxes: [{ name: "GST", rate: 5 }, { name: "QST", rate: 9.975 }],
  notes: "Pay by Interac e-Transfer to lena@example.com or wire: Bank 001, transit 12345, account 1234567." };
const client = { rate: 112.5, email: "ap@northwind.example", address: "1 Main St\nOttawa ON K1P 1A1", contact: "Claire Dubé", taxId: "EU123", dueDays: 30 };
const make = (doc, extra = {}) => makeDoc({ name: "Northwind", c: client, me: { ...me }, contractor: { name: me.from }, doc, period, list, number: "2027-0001", now, ...extra });

test("the invoice: who from and to, number, dates and terms, the service period, dated lines with hours × rate, the hours, subtotal, each tax, the total and how to pay", () => {
  const out = make("invoice");
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["Lena Ortiz Consulting", "12 Rue Example", "Gatineau QC J8X 1A1", "+1 613 555 0100", "GST/HST: 123456789 RT0001", "QST: 1234567890 TQ0001",
    "INVOICE", "INVOICE NO. 2027-0001", "DATE January 4, 2027", "DUE DATE February 3, 2027", "TERMS Net 30",
    "BILL TO", "Northwind", "Attn: Claire Dubé", "1 Main St", "Ottawa ON K1P 1A1", "ap@northwind.example", "Tax ID: EU123",
    "SERVICE PERIOD December 1, 2026 to December 31, 2026",
    "DATE", "DESCRIPTION", "HOURS", "RATE", "AMOUNT",
    "Dec 8, 2026", "Checkout: retries no longer charge twice", "Added an idempotency key", "3.50", "$112.50", "$393.75",
    "Planning call with the team", "Hours 9.75", "Subtotal $1,096.88", "GST (5%) $54.84", "QST (9.975%) $109.41", "Total due (CAD) $1,261.13",
    "PAYMENT", "Pay by Interac e-Transfer to lena@example.com"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!text.includes("Looked into flaky test"), "work that isn't billable stays off the bill");
  assert.equal(text.split("$1,261.13").length - 1, 1, `the total once, at the bottom\n${text}`);
  assert.equal(text.split("lena@example.com").length - 1, 1, "your email once: your notes give it");
  assert.equal(out.invoice.total, 1261.13);
  // Free previews stay watermarked.
  const preview = pdfText(make("invoice", { preview: true, number: undefined }).files[0][1]);
  assert.match(preview, /Preview — not a valid invoice/);
});

// The cells of a sheet by reference: { s: style id, t: type, v: cached value, f: formula }.
const cellsOf = (sheet) => Object.fromEntries([...sheet.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/g)].map(([, ref, attrs, body = ""]) => [ref, {
  s: /s="(\d+)"/.exec(attrs)?.[1], t: /t="(\w+)"/.exec(attrs)?.[1], f: /<f>(.*?)<\/f>/.exec(body)?.[1], v: /<v>(.*?)<\/v>/.exec(body)?.[1] ?? /<t[^>]*>(.*?)<\/t>/.exec(body)?.[1],
}]));
// A style's number format code and alignment, from styles.xml.
const styleOf = (styles, id) => {
  const xf = [...styles.split("<cellXfs")[1].matchAll(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/g)][+id][0];
  const fmt = /numFmtId="(\d+)"/.exec(xf)[1], fill = /fillId="(\d+)"/.exec(xf)[1];
  const code = new RegExp(`<numFmt numFmtId="${fmt}" formatCode="([^"]*)"`).exec(styles)?.[1] ?? fmt;
  const fills = [...styles.split("<fills")[1].split("</fills>")[0].matchAll(/<fill>.*?<\/fill>/g)].map((m) => /fgColor rgb="(\w+)"/.exec(m[0])?.[1] ?? null);
  return { code: code.replaceAll("&quot;", '"'), wrap: /wrapText="1"/.test(xf), top: /vertical="top"/.test(xf), fill: fills[+fill] };
};

// Each page's text, in order (pdftotext ends each page with a form feed).
const pageTexts = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return execFileSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" }).split("\f").slice(0, -1).map((p) => p.replace(/[\s  ]+/g, " ")); };
const invoiceOf = (out) => out.files.find(([n]) => n.endsWith(".pdf"))[1];

test("a signed invoice says where to verify it, readably and as a link; the record is small print, and previews don't point there", () => {
  const signed = invoiceOf(make("invoice", { proof: true }));
  const text = pdfText(signed);
  assert.ok(text.includes("Verify at workstub.dev/verify"), text);
  assert.match(signed.toString("latin1"), /\/URI \(https:\/\/workstub\.dev\/verify\)/, "a link");
  assert.match(text, /Verify at workstub\.dev\/verify · Backed by 3 recorded sessions · record [0-9a-f]{16}/, "one footer line");
  const ops = drawn(signed);
  const sizeOf = (s) => Number(new RegExp(`/F\\d+ ([\\d.]+) Tf [^<]*<${Buffer.from(s, "latin1").toString("hex")}`, "i").exec(ops)?.[1]);
  assert.ok(sizeOf("Verify at") >= 7.5, "the link is readable");
  for (const out of [make("invoice"), make("invoice", { preview: true, number: undefined })]) assert.ok(!pdfText(invoiceOf(out)).includes("workstub.dev/verify"), "nothing to verify without a proof");
  const fr = pdfText(invoiceOf(makeDoc({ name: "Northwind", c: { ...client, locale: "fr-CA" }, me: { ...me }, contractor: { name: me.from }, doc: "invoice", period, list, number: "2027-0001", now, proof: true })));
  assert.ok(fr.includes("Vérifier sur workstub.dev/verify"), fr);
});

test("a long invoice: the table's header on every page, and the totals never alone, whatever the number of lines", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => entry(1 + (i % 9), `2026-12-${String(1 + (i % 28)).padStart(2, "0")}`, 1 + (i % 3) * 0.25, i % 4 ? `Task ${i + 1}` : `Task ${i + 1}: a longer description that wraps onto a second line in the description column\nWith a detail.`, { session: `s${i}`, key: `k${i}` }));
  for (let n = 6; n <= 40; n += 1) {
    const pages = pageTexts(invoiceOf(make("invoice", { list: many(n) })));
    const last = pages.length - 1;
    assert.ok(pages[last].includes("Total due") && pages[last].includes("PAYMENT"), `n=${n}: the totals and how to pay on the last page`);
    assert.match(pages[last], /Task \d+/, `n=${n}: at least one line above the totals`);
    pages.forEach((p, i) => { if (/Task \d+/.test(p)) assert.ok(p.includes("DESCRIPTION"), `n=${n}, page ${i + 1}: the table's header`); });
    pages.slice(1).forEach((p, i) => assert.ok(p.includes("Invoice 2027-0001"), `n=${n}, page ${i + 2}: which invoice`));
    pages.forEach((p, i) => assert.equal(p.includes(`Page ${i + 1} of ${pages.length}`), pages.length > 1, `n=${n}: page numbers, when there are several`));
  }
});

test("the timesheet: a branded header, one row per entry with real dates, times, hours and money, wrapped descriptions, stripes, and totals as formulas with their values", () => {
  const xlsx = make("timesheet").files[0][1];
  const sheet = unzipText(xlsx, "xl/worksheets/sheet1.xml"), styles = unzipText(xlsx, "xl/styles.xml");
  const cells = cellsOf(sheet), st = (ref) => styleOf(styles, cells[ref].s);
  // The header: a green band with the title and who it's from, then client, period and currency.
  assert.equal(cells.A1.v, "Timesheet");
  assert.equal(st("A1").fill, "FF20583D", "the title on Workstub's green");
  assert.equal(st("I1").fill, "FF20583D", "the band runs the width of the table");
  assert.equal(cells.I1.v, "Lena Ortiz Consulting");
  assert.match(sheet, /Northwind/);
  assert.match(sheet, /Dec 1, 2026 to Dec 31, 2026/);
  for (const h of ["Date", "Start", "End", "Session", "Description", "Recorded h", "Billable h", "Rate", "Amount"]) assert.match(sheet, new RegExp(`<t xml:space="preserve">${h}</t>`), h);
  assert.equal(st("A6").fill, "FF20583D", "the header row in Workstub's green");
  // Dates are dates (no time of day), times are times, hours 0.00, money with its currency.
  assert.equal(cells.A7.v, "46364", "a real date (Dec 8, 2026), a whole number");
  assert.equal(cells.A7.t, undefined, "a number, not text");
  assert.equal(st("A7").code, "yyyy-mm-dd");
  assert.equal(st("B7").code, "hh:mm");
  assert.ok(+cells.B7.v > 0 && +cells.B7.v < 1, "a time of day: a fraction of a day");
  assert.equal(st("F7").code, "0.00");
  assert.equal(st("H7").code, '#,##0.00 [$CAD]');
  assert.equal(st("I7").code, '#,##0.00 [$CAD]');
  assert.ok(st("E7").wrap && st("E7").top, "descriptions wrap, rows align to the top");
  assert.ok(!/<row r="7"[^>]*customHeight/.test(sheet), "entry rows keep their automatic height, so wrapped text shows");
  // Subtle stripes: every other entry row on a light fill.
  assert.equal(st("E7").fill, null);
  assert.match(st("E8").fill, /^FF[EF][0-9A-F]{5}$/, "a light stripe");
  assert.equal(st("A8").fill, st("I8").fill, "the whole row");
  // Work added by hand: no times, no recorded hours, marked as such.
  assert.equal(cells.D10.v, "added by hand");
  assert.equal(cells.B10.v, undefined, "no start time");
  assert.equal(cells.F10.v, undefined, "no recorded hours");
  // The totals: formulas, with their values for viewers that don't compute.
  const rows = [...sheet.matchAll(/<row r="(\d+)"/g)].map((m) => +m[1]);
  assert.equal(rows.at(-1), 7 + list.length - 1, "a total row right after the billable entries");
  assert.deepEqual([cells.F11.f, cells.F11.v], ["SUM(F7:F10)", "8.45"], "recorded hours");
  assert.deepEqual([cells.G11.f, cells.G11.v], ["SUM(G7:G10)", "9.75"], "billable hours, the invoice's");
  assert.deepEqual([cells.I11.f, cells.I11.v], ["SUM(I7:I10)", "1096.88"], "the invoice's subtotal");
  assert.equal(st("I11").code, '#,##0.00 [$CAD]');
  assert.match(sheet, /<autoFilter ref="A6:I10"\/>/);
  assert.match(sheet, /<col min="5" max="5" width="5\d"/, "the description column is wide");
});

test("the timesheet's columns fit their headings and labels in every language", () => {
  for (const locale of ["en-CA", "fr-CA", "es-ES"]) {
    const sheet = unzipText(makeDoc({ name: "Northwind", c: { ...client, locale }, me: { ...me }, contractor: { name: me.from }, doc: "timesheet", period, list, now }).files[0][1], "xl/worksheets/sheet1.xml");
    const widths = [...sheet.matchAll(/<col min="(\d+)" max="\d+" width="(\d+)"/g)].map((m) => +m[2]);
    const cells = cellsOf(sheet);
    // Bold headings need about one width unit a character; the session column holds "added by hand".
    for (const [i, c] of ["A", "B", "C", "D", "E", "F", "G", "H", "I"].entries()) assert.ok(cells[`${c}6`].v.length + 1 <= widths[i], `${locale} ${c}6 "${cells[`${c}6`].v}" fits ${widths[i]}`);
    assert.ok(cells.D10.v.length + 1 <= widths[3], `${locale} "${cells.D10.v}" fits`);
  }
});

test("the timesheet keeps its header in view and prints on landscape pages one page wide, the header row repeated", () => {
  const xlsx = make("timesheet").files[0][1];
  const sheet = unzipText(xlsx, "xl/worksheets/sheet1.xml"), book = unzipText(xlsx, "xl/workbook.xml");
  assert.match(sheet, /<pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"\/>/, "rows down to the header stay in view");
  assert.match(sheet, /<sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
  assert.match(sheet, /<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"\/>/);
  assert.match(sheet, /<oddFooter>.*&amp;P.*&amp;N<\/oddFooter>/, "page numbers");
  assert.match(book, /<definedName name="_xlnm.Print_Titles" localSheetId="0">'Timesheet'!\$6:\$6<\/definedName>/);
  assert.match(book, /<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'Timesheet'!\$A\$6:\$I\$10<\/definedName>/);
  assert.match(book, /<calcPr [^>]*fullCalcOnLoad="1"/, "apps that compute recompute the totals on opening");
});

test("the timesheet's verification sheet: where to check it, the record and each session's record head", () => {
  const signed = make("timesheet", { proof: true }).files[0][1];
  const book = unzipText(signed, "xl/workbook.xml");
  assert.match(book, /<sheet name="Verification" sheetId="2"/);
  const cells = cellsOf(unzipText(signed, "xl/worksheets/sheet2.xml"));
  const all = Object.values(cells);
  const link = all.find((c) => c.f?.startsWith("HYPERLINK"));
  assert.equal(link.f, 'HYPERLINK(&quot;https://workstub.dev/verify&quot;,&quot;workstub.dev/verify&quot;)');
  assert.equal(link.t, "str", "the link's text is cached as a string");
  assert.equal(link.v, "workstub.dev/verify");
  assert.ok(all.some((c) => /^[0-9a-f]{64}$/.test(c.v ?? "")), "the record");
  for (const s of ["s_000001", "s_000002", "s_000003"]) assert.ok(all.some((c) => c.v === s), s);
  assert.ok(all.some((c) => c.v === "a".repeat(64)), "each session's record head");
  // Without a proof (no signature to check), no link to the verify page.
  assert.ok(!unzipText(make("timesheet").files[0][1], "xl/worksheets/sheet2.xml").includes("HYPERLINK"));
});

test("the timesheet in French: its own words, the same numbers and formats", () => {
  const fr = makeDoc({ name: "Northwind", c: { ...client, locale: "fr-CA" }, me: { ...me }, contractor: { name: me.from }, doc: "timesheet", period, list, now, proof: true }).files[0][1];
  const sheet = unzipText(fr, "xl/worksheets/sheet1.xml");
  assert.equal(cellsOf(sheet).A1.v, "Feuille de temps");
  assert.match(sheet, />Description</);
  assert.match(sheet, />ajouté à la main</);
  assert.match(unzipText(fr, "xl/workbook.xml"), /<sheet name="Vérification" sheetId="2"/);
  assert.equal(cellsOf(sheet).I11.v, "1096.88");
});

test("the work report: the numbers, hours per day as vector bars in Workstub's green, then the work day by day; no weekday chart", () => {
  const buf = make("report").files[0][1];
  const text = pdfText(buf);
  const s = stats(list.filter((v) => v.billable).map((v) => rowOf({ ...v })), { from: "2026-12-01", to: "2026-12-31", rate: 112.5 });
  for (const w of ["WORK REPORT", "Northwind", "December 1, 2026 to December 31, 2026",
    "HOURS", "9.75", "AMOUNT", "$1,096.88", "SESSIONS", "3", "DAYS WORKED", "3",
    "Average per day worked", "3.25 h", "Longest day", "Dec 9", "5.25 h", "Recorded", "8.45 h", "Added by hand", "1.00 h",
    "Hours per day", "Work by day", "Tuesday, December 8, 2026", "Checkout: retries no longer charge twice", "Wednesday, December 9, 2026", "Moved invoices to the new billing API", "Monday, December 14, 2026", "Planning call with the team"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  for (const w of ["Hours by weekday", "Billed vs recorded", "Mon Tue"]) assert.ok(!text.includes(w), `no "${w}"`);
  assert.equal(s.hours, 9.75);
  assert.equal(s.daysWorked, 3);
  assert.ok(!/\d\s?%/.test(text), "no percentage of recorded time");
  assert.ok(pageTexts(buf)[0].includes("Work by day"), "a short report's work starts on its first page");
  assert.ok(!buf.toString("latin1").includes("/Image"), "charts are drawn, not pictures");
  const ops = drawn(buf);
  assert.ok(ops.includes("0.125 0.345 0.239 rg"), "bars in #20583d");
  assert.ok((ops.match(/ c\b/g) || []).length > 8, "bars with rounded ends (curves)");
});

test("the work report's work by day: each day's entries under it, in order, with the day's billed total; each entry's evidence; recorded and added by hand told apart", () => {
  const pages = pageTexts(make("report", { proof: true }).files[0][1]);
  const text = pages.join(" ");
  const work = text.slice(text.indexOf("Work by day"));
  const at = (w) => { const i = work.indexOf(w); assert.ok(i >= 0, `missing "${w}"\n${work}`); return i; };
  // Days in order, each followed by its own entries, then the next day.
  const order = ["Tuesday, December 8, 2026 3.50 h", "Checkout: retries no longer charge twice", "Added an idempotency key",
    "Wednesday, December 9, 2026 5.25 h", "Moved invoices to the new billing API", "Fixed the CSV export's dates",
    "Monday, December 14, 2026 1.00 h", "Planning call with the team"];
  order.reduce((prev, w) => { const i = at(w); assert.ok(i > prev, `"${w}" in order`); return i; }, -1);
  // Recorded work: its session, agent, files and recorded time (the evidence), and the hours billed.
  assert.match(work, /Checkout: retries no longer charge twice .*?3\.50 h/);
  assert.match(work, /s_000001 · claude-code · 3 files changed · 3\.40 h recorded/);
  // Work added by hand: marked as such, with no recorded time or session.
  assert.match(work, /Planning call with the team .*?ADDED BY HAND/);
  assert.ok(!/Planning call with the team[^]*?h recorded/.test(work), "no recorded time for work added by hand");
  assert.ok(text.includes("Verify at workstub.dev/verify"));
});

test("the work report never leaves a day's heading at the foot of a page", () => {
  const many = Array.from({ length: 40 }, (_, i) => entry(1 + (i % 9), `2026-12-${String(1 + Math.floor(i / 2)).padStart(2, "0")}`, 1, `Task ${i + 1}${i % 3 ? "" : "\nA second line of detail about this task, long enough to wrap in the report."}`, { session: `s${i}`, key: `k${i}` }));
  const pages = pageTexts(make("report", { list: many }).files[0][1]);
  assert.ok(pages.length >= 3);
  for (const [i, p] of pages.entries()) {
    const days = [...p.matchAll(/(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), December \d+, 2026/g)];
    if (days.length) assert.match(p.slice(days.at(-1).index), /Task \d+/, `page ${i + 1}: its last day heading has work under it`);
  }
});

test("work that isn't billable is left out of every document, like the invoice", () => {
  const sheet = unzipText(make("timesheet").files[0][1], "xl/worksheets/sheet1.xml");
  assert.ok(!sheet.includes("Looked into flaky test"), "not on the timesheet");
  assert.ok(!pdfText(make("report").files[0][1]).includes("Looked into flaky test"), "not in the report");
});

test("work of 0 h is left out of every document", () => {
  const zero = entry(5, "2026-12-10", 0, "Opened the repo and closed it");
  const withZero = (doc) => make(doc, { list: [...list, zero] });
  const sheet = unzipText(withZero("timesheet").files[0][1], "xl/worksheets/sheet1.xml");
  assert.ok(!sheet.includes("Opened the repo"), "not on the timesheet");
  assert.ok(!pdfText(withZero("report").files[0][1]).includes("Opened the repo"), "not in the report");
  assert.ok(!pdfText(withZero("invoice").files.find(([n]) => n.endsWith(".pdf"))[1]).includes("Opened the repo"), "not on the invoice");
  assert.deepEqual(makeDoc({ name: "Northwind", c: client, me, contractor: {}, doc: "timesheet", period, list: [zero], now }), { files: [], empty: true }, "only 0 h: nothing to make");
});

// A zip's entries as its central directory lists them, each checked against its CRC; and where
// the end record sits. LibreOffice looks for the end record in the last 512 + 22 bytes only.
function zipCheck(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  const out = [];
  for (let at = buf.readUInt32LE(end + 16), i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const crc = buf.readUInt32LE(at + 16), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = inflateRawSync(buf.subarray(start, start + size));
    assert.equal(buf.readUInt32LE(local + 14), crc, `${name}: local and central CRCs agree`);
    assert.equal(crc32(data), crc, `${name}: CRC matches its contents`);
    out.push(name);
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return { names: out, tail: buf.length - end };
}
const keys = generateKeyPairSync("ed25519");
const pub = keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
const signer = (m) => sign(null, m, keys.privateKey).toString("base64url");

test("a signed timesheet opens everywhere: the proof sits in a local header's extra field, the zip's end record stays last, and every CRC holds after signing", async () => {
  const unsigned = make("timesheet", { proof: true }).files[0][1];
  const signed = Buffer.from(await seal(unsigned, signer));
  const z = zipCheck(signed);
  assert.equal(z.tail, 22, "no zip comment: LibreOffice finds the end record");
  assert.ok(z.names.includes("xl/worksheets/sheet1.xml"));
  assert.equal(signed.readUInt16LE(28) > 12288, true, "the proof is the first entry's extra field");
  const r = await checkSeal(signed, pub);
  assert.equal(r.status, "valid");
  assert.equal(r.proof.doc, "timesheet");
  const edited = Buffer.from(signed); edited[edited.length - 30] ^= 1;
  assert.equal((await checkSeal(edited, pub)).status, "changed");
});

test("timesheets signed before, with the proof as the zip's comment, still check out", async () => {
  const old = xlsx([{ name: "Timesheet", rows: [["Date"], [46364]] }], { comment: sealLine({ doc: "timesheet", client: "Northwind", lines: [] }) });
  const signed = await seal(old, signer);
  assert.equal(zipCheck(Buffer.from(signed)).tail > 12288, true, "the proof is the comment");
  assert.equal((await checkSeal(signed, pub)).status, "valid");
});
