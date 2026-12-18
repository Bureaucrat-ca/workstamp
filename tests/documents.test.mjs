// The two documents as a client reads them (pdftotext, the xlsx's XML) and as they are built: a
// standard invoice and a styled timesheet with formulas (and the timesheet's free preview, a PDF).
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync, inflateSync } from "node:zlib";
import { makeDoc } from "../lib/paperwork.mjs";
import { xlsx } from "../lib/xlsx.mjs";
import { checkSeal, seal, sealLine } from "../site/seal.js";
import { unzipText } from "./unzip.mjs";

const dir = mkdtempSync(join(tmpdir(), "ws-docs-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const pdfText = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return execFileSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" }).replace(/[\s  ]+/g, " "); };
// A preview's text in drawing order: its rotated PREVIEW mark scrambles -layout's columns.
const rawText = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return execFileSync("pdftotext", ["-raw", f, "-"], { encoding: "utf8" }).replace(/[\s  ]+/g, " "); };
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

test("the invoice: who from and to, number, dates and terms, the service period, the period's line with hours × rate, the hours, subtotal, each tax, the total and how to pay", () => {
  const out = make("invoice");
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["Lena Ortiz Consulting", "12 Rue Example", "Gatineau QC J8X 1A1", "+1 613 555 0100", "GST/HST: 123456789 RT0001", "QST: 1234567890 TQ0001",
    "INVOICE", "INVOICE NO. 2027-0001", "DATE January 4, 2027", "DUE DATE February 3, 2027", "TERMS Net 30",
    "BILL TO", "Northwind", "Attn: Claire Dubé", "1 Main St", "Ottawa ON K1P 1A1", "ap@northwind.example", "Tax ID: EU123",
    "SERVICE PERIOD December 1, 2026 to December 31, 2026",
    "DESCRIPTION HOURS RATE (CAD) AMOUNT (CAD)", "Professional services 9.75 $112.50 $1,096.88", "Subtotal $1,096.88", "GST (5%) $54.84", "QST (9.975%) $109.41", "Total due (CAD) $1,261.13",
    "PAYMENT", "Pay by Interac e-Transfer to lena@example.com"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  for (const w of ["Looked into flaky test", "Checkout: retries", "Planning call", "Dec 8, 2026"]) assert.ok(!text.includes(w), `no "${w}": the tasks are the timesheet's`);
  assert.deepEqual(out.invoice.lines.map((l) => l.hours), [3.5, 4, 1.25, 1], "it bills every billable entry, and only those");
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

test("a signed invoice says it is digitally signed and timestamped and where to verify it, readably and as a link; the record is small print", () => {
  const signed = invoiceOf(make("invoice", { proof: true }));
  const text = pdfText(signed);
  assert.match(signed.toString("latin1"), /\/URI \(https:\/\/workstub\.dev\/verify\)/, "a link");
  assert.match(text, /Digitally signed and timestamped · Verify at workstub\.dev\/verify · Backed by 3 recorded sessions · record [0-9a-f]{16}/, "one footer line");
  const ops = drawn(signed);
  const sizeOf = (s) => Number(new RegExp(`/F\\d+ ([\\d.]+) Tf [^<]*<${Buffer.from(s, "latin1").toString("hex")}`, "i").exec(ops)?.[1]);
  assert.ok(sizeOf("Digitally signed") >= 7.5, "the link is readable");
  const fr = pdfText(invoiceOf(makeDoc({ name: "Northwind", c: { ...client, locale: "fr-CA" }, me: { ...me }, contractor: { name: me.from }, doc: "invoice", period, list, number: "2027-0001", now, proof: true })));
  assert.ok(fr.includes("Signée numériquement et horodatée · Vérifier sur workstub.dev/verify"), fr);
  const es = pdfText(invoiceOf(makeDoc({ name: "Northwind", c: { ...client, locale: "es-ES" }, me: { ...me }, contractor: { name: me.from }, doc: "invoice", period, list, number: "2027-0001", now, proof: true })));
  assert.ok(es.includes("Firmada digitalmente y con sello de tiempo · Verificar en workstub.dev/verify"), es);
});

test("previews and unsigned invoices don't claim a signature: a Professional's exact preview points where to verify, nothing else does", () => {
  const draft = pdfText(invoiceOf(make("invoice", { proof: true, draft: true })));
  assert.ok(draft.includes("Verify at workstub.dev/verify · Backed by 3 recorded sessions"), draft);
  for (const [why, out] of [["a Professional's preview", draft], ["unsigned (made on this computer)", pdfText(invoiceOf(make("invoice")))], ["a free preview", pdfText(invoiceOf(make("invoice", { preview: true, number: undefined })))]]) {
    assert.ok(!/signed|timestamped/i.test(out), `${why}: no claim\n${out}`);
    if (why !== "a Professional's preview") assert.ok(!out.includes("workstub.dev/verify"), `${why}: nothing to verify`);
  }
});

test("many entries: still one page and one line; a long fixed fee: the table's header on every page, and the totals never alone", () => {
  const many = Array.from({ length: 200 }, (_, i) => entry(1 + (i % 9), `2026-12-${String(1 + (i % 28)).padStart(2, "0")}`, 1 + (i % 3) * 0.25, `Task ${i + 1}`, { session: `s${i}`, key: `k${i}` }));
  const one = pageTexts(invoiceOf(make("invoice", { list: many })));
  assert.equal(one.length, 1);
  assert.equal((one[0].match(/Professional services/g) || []).length, 1);
  // A fee over many months: one line per month, as many pages as it takes.
  const fee = (months) => {
    const until = new Date(2026, 11 + months, 1);
    return makeDoc({ name: "Northwind", c: { ...client, feePerYear: 120000, invoiceDescription: "Retainer" }, me: { ...me }, contractor: { name: me.from }, doc: "invoice", list,
      period: { from: new Date("2026-12-01T00:00:00").toISOString(), until: until.toISOString() }, number: "2027-0001", now });
  };
  for (let n = 6; n <= 40; n += 1) {
    const pages = pageTexts(invoiceOf(fee(n)));
    const last = pages.length - 1;
    assert.ok(pages[last].includes("Total due") && pages[last].includes("PAYMENT"), `n=${n}: the totals and how to pay on the last page`);
    assert.match(pages[last], /Retainer/, `n=${n}: at least one line above the totals`);
    pages.forEach((p, i) => { if (/Retainer/.test(p)) assert.ok(p.includes("DESCRIPTION"), `n=${n}, page ${i + 1}: the table's header`); });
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
  assert.equal(st("K1").fill, "FF20583D", "the band runs the width of the table");
  assert.equal(cells.K1.v, "Lena Ortiz Consulting");
  assert.match(sheet, /Northwind/);
  assert.match(sheet, /Dec 1, 2026 to Dec 31, 2026/);
  assert.deepEqual(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"].map((c) => cells[`${c}6`].v), ["Date", "Start", "End", "Session", "Source", "Description", "Files", "Recorded h", "Billable h", "Rate", "Amount"]);
  assert.equal(st("A6").fill, "FF20583D", "the header row in Workstub's green");
  // Dates are dates (no time of day), times are times, hours 0.00, money with its currency.
  assert.equal(cells.A7.v, "46364", "a real date (Dec 8, 2026), a whole number");
  assert.equal(cells.A7.t, undefined, "a number, not text");
  assert.equal(st("A7").code, "yyyy-mm-dd");
  assert.equal(st("B7").code, "hh:mm");
  assert.ok(+cells.B7.v > 0 && +cells.B7.v < 1, "a time of day: a fraction of a day");
  assert.equal(st("H7").code, "0.00");
  assert.equal(st("J7").code, '#,##0.00 [$CAD]');
  assert.equal(st("K7").code, '#,##0.00 [$CAD]');
  assert.ok(st("F7").wrap && st("F7").top, "descriptions wrap, rows align to the top");
  assert.ok(!/<row r="7"[^>]*customHeight/.test(sheet), "entry rows keep their automatic height, so wrapped text shows");
  // Subtle stripes: every other entry row on a light fill.
  assert.equal(st("F7").fill, null);
  assert.match(st("F8").fill, /^FF[EF][0-9A-F]{5}$/, "a light stripe");
  assert.equal(st("A8").fill, st("K8").fill, "the whole row");
  // Where each line comes from (what the work report used to show): recorded, with its session
  // and the files it changed, or added by hand, with no session, times, files or recorded hours.
  assert.deepEqual([cells.D7.v, cells.E7.v, cells.G7.v], ["s_000001", "Recorded", "3"]);
  assert.equal(cells.E10.v, "Added by hand");
  for (const c of ["B10", "D10", "G10", "H10"]) assert.equal(cells[c].v, undefined, `${c}: nothing for work added by hand`);
  // The totals: formulas, with their values for viewers that don't compute.
  const rows = [...sheet.matchAll(/<row r="(\d+)"/g)].map((m) => +m[1]);
  assert.equal(rows.at(-1), 7 + list.length - 1, "a total row right after the billable entries");
  assert.deepEqual([cells.H11.f, cells.H11.v], ["SUM(H7:H10)", "8.45"], "recorded hours");
  assert.deepEqual([cells.I11.f, cells.I11.v], ["SUM(I7:I10)", "9.75"], "billable hours, the invoice's");
  assert.deepEqual([cells.K11.f, cells.K11.v], ["SUM(K7:K10)", "1096.88"], "the invoice's subtotal");
  assert.equal(st("K11").code, '#,##0.00 [$CAD]');
  assert.match(sheet, /<autoFilter ref="A6:K10"\/>/);
  assert.match(sheet, /<col min="6" max="6" width="5\d"/, "the description column is wide");
});

test("the timesheet's columns fit their headings and labels in every language", () => {
  for (const locale of ["en-CA", "fr-CA", "es-ES"]) {
    const sheet = unzipText(makeDoc({ name: "Northwind", c: { ...client, locale }, me: { ...me }, contractor: { name: me.from }, doc: "timesheet", period, list, now }).files[0][1], "xl/worksheets/sheet1.xml");
    const widths = [...sheet.matchAll(/<col min="(\d+)" max="\d+" width="(\d+)"/g)].map((m) => +m[2]);
    const cells = cellsOf(sheet);
    // Bold headings need about one width unit a character; the source column holds "Added by hand".
    for (const [i, c] of ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"].entries()) assert.ok(cells[`${c}6`].v.length + 1 <= widths[i], `${locale} ${c}6 "${cells[`${c}6`].v}" fits ${widths[i]}`);
    assert.ok(cells.E10.v.length + 1 <= widths[4], `${locale} "${cells.E10.v}" fits`);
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
  assert.match(book, /<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'Timesheet'!\$A\$6:\$K\$10<\/definedName>/);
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
  assert.match(sheet, />Ajouté à la main</);
  assert.match(sheet, />Fichiers</);
  assert.match(unzipText(fr, "xl/workbook.xml"), /<sheet name="Vérification" sheetId="2"/);
  assert.equal(cellsOf(sheet).K11.v, "1096.88");
});

test("no work report: Workstub makes two documents, the timesheet and the invoice", () => {
  assert.throws(() => make("report"), /the timesheet and the invoice/);
});

test("the timesheet's free preview: a PDF marked PREVIEW with each line's date, work, source and hours and the total; no proof", () => {
  const [[name, buf]] = make("timesheet", { preview: true }).files;
  assert.match(name, /^timesheet-preview-Northwind-2026-12-01\.pdf$/);
  const text = rawText(buf);
  for (const w of ["TIMESHEET", "Northwind", "December 1, 2026 to December 31, 2026", "DATE", "DESCRIPTION", "SOURCE", "HOURS",
    "Dec 8, 2026", "Checkout: retries no longer charge twice", "Recorded", "3.50", "Planning call with the team", "Added by hand", "Total 9.75",
    "Preview — not a valid timesheet"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!text.includes("Verify at"), "nothing to verify");
});

test("work that isn't billable is left out of every document, like the invoice", () => {
  const sheet = unzipText(make("timesheet").files[0][1], "xl/worksheets/sheet1.xml");
  assert.ok(!sheet.includes("Looked into flaky test"), "not on the timesheet");
  assert.ok(!rawText(make("timesheet", { preview: true }).files[0][1]).includes("Looked into flaky test"), "not in its preview");
});

test("work of 0 h is left out of every document", () => {
  const zero = entry(5, "2026-12-10", 0, "Opened the repo and closed it");
  const withZero = (doc, extra = {}) => make(doc, { list: [...list, zero], ...extra });
  const sheet = unzipText(withZero("timesheet").files[0][1], "xl/worksheets/sheet1.xml");
  assert.ok(!sheet.includes("Opened the repo"), "not on the timesheet");
  assert.ok(!rawText(withZero("timesheet", { preview: true }).files[0][1]).includes("Opened the repo"), "not in its preview");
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

test("spreadsheets are in Arial: the contractor's document, familiar in every accounting tool", () => {
  const buf = xlsx([{ name: "Timesheet", rows: [["Date", "Hours"], ["2026-11-02", 2.5]], widths: [12, 8] }]);
  let end = buf.length - 22;
  while (buf.readUInt32LE(end) !== 0x06054b50) end--;
  let styles = null;
  for (let at = buf.readUInt32LE(end + 16), i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42), name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (name === "xl/styles.xml") styles = inflateRawSync(buf.subarray(start, start + size)).toString("utf8");
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  const names = [...new Set([...styles.matchAll(/<name val="([^"]+)"\/>/g)].map((m) => m[1]))];
  assert.deepEqual(names, ["Arial"], `fonts: ${names}`);
});
