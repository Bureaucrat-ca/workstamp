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

test("the invoice: who from and to, number, dates and terms, the service period, dated lines with hours × rate, subtotal, each tax, the total and how to pay", () => {
  const out = make("invoice");
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["Lena Ortiz Consulting", "12 Rue Example", "Gatineau QC J8X 1A1", "lena@example.com", "+1 613 555 0100", "GST/HST 123456789 RT0001", "QST 1234567890 TQ0001",
    "INVOICE", "Invoice no. 2027-0001", "Issue date January 4, 2027", "Due date February 3, 2027", "Payment terms 30 days",
    "BILLED TO", "Northwind", "Attn: Claire Dubé", "1 Main St", "Ottawa ON K1P 1A1", "ap@northwind.example", "Tax ID EU123",
    "SERVICE PERIOD", "December 1, 2026 to December 31, 2026",
    "DATE", "DESCRIPTION", "HOURS", "RATE", "AMOUNT",
    "Dec 8, 2026", "Checkout: retries no longer charge twice", "Added an idempotency key", "3.50", "$112.50", "$393.75",
    "Planning call with the team", "Subtotal", "$1,096.88", "GST 5%", "$54.84", "QST 9.975%", "$109.41", "TOTAL DUE (CAD)", "$1,261.13",
    "PAYMENT", "Pay by Interac e-Transfer"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!text.includes("Looked into flaky test"), "work that isn't billable stays off the bill");
  assert.ok(text.indexOf("AMOUNT DUE") < text.indexOf("$1,261.13") && text.indexOf("$1,261.13") < text.indexOf("DESCRIPTION"), `the amount due stands out at the top\n${text}`);
  assert.equal(out.invoice.total, 1261.13);
  // Free previews stay watermarked.
  const preview = pdfText(make("invoice", { preview: true, number: undefined }).files[0][1]);
  assert.match(preview, /PREVIEW/);
});

test("the timesheet: a header block, one styled row per entry, hours and money formats, a frozen header, and totals as formulas", () => {
  const xlsx = make("timesheet").files[0][1];
  const sheet = unzipText(xlsx, "xl/worksheets/sheet1.xml"), styles = unzipText(xlsx, "xl/styles.xml");
  assert.match(sheet, /<pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"\/>/, "rows above the first entry stay in view");
  assert.match(sheet, /Northwind/);
  assert.match(sheet, /Dec 1, 2026 to Dec 31, 2026/);
  for (const h of ["Date", "Start", "End", "Session", "Description", "Recorded h", "Billable h", "Rate", "Amount"]) assert.match(sheet, new RegExp(`<t xml:space="preserve">${h}</t>`), h);
  assert.match(styles, /<fgColor rgb="FF20583D"\/>/, "the header row in Workstub's green");
  assert.match(styles, /formatCode="0\.00"/);
  assert.match(styles, /formatCode="#,##0\.00"/);
  assert.match(styles, /formatCode="yyyy-mm-dd"/);
  assert.match(styles, /formatCode="hh:mm"/);
  const rows = [...sheet.matchAll(/<row r="(\d+)"/g)].map((m) => +m[1]);
  assert.equal(rows.at(-1), 7 + list.length - 1, "a total row right after the billable entries");
  const total = new RegExp(`<row r="${rows.at(-1)}".*?</row>`).exec(sheet)[0];
  assert.match(total, /<f>SUM\(F7:F10\)<\/f><v>8\.45<\/v>/, "recorded hours");
  assert.match(total, /<f>SUM\(G7:G10\)<\/f><v>9\.75<\/v>/, "billable hours, the invoice's");
  assert.match(total, /<f>SUM\(I7:I10\)<\/f><v>1096\.88<\/v>/, "the invoice's subtotal");
  assert.match(sheet, /<c r="A7" s="\d+"><v>46364<\/v><\/c>/, "a real date (Dec 8, 2026)");
  assert.match(sheet, /<autoFilter ref="A6:I10"\/>/);
  assert.match(sheet, /<col min="5" max="5" width="5\d"/, "the description column is wide");
});

test("the work report: a page of numbers and vector charts in Workstub's green (no images), then the work day by day", () => {
  const buf = make("report").files[0][1];
  const text = pdfText(buf);
  const s = stats(list.filter((v) => v.billable).map((v) => rowOf({ ...v })), { from: "2026-12-01", to: "2026-12-31", rate: 112.5 });
  for (const w of ["WORK REPORT", "Northwind", "December 1, 2026 to December 31, 2026",
    "HOURS", "9.75", "AMOUNT", "$1,096.88", "SESSIONS", "3", "DAYS WORKED", "3",
    "Average per day worked", "3.25 h", "Longest day", "Dec 9", "5.25 h", "Recorded", "8.45 h", "Added by hand", "1.00 h",
    "Hours per day", "Hours by weekday", "Mon", "Sun",
    "Work by day", "Tuesday, December 8, 2026", "Checkout: retries no longer charge twice", "Wednesday, December 9, 2026", "Moved invoices to the new billing API", "Monday, December 14, 2026", "Planning call with the team"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.equal(s.hours, 9.75);
  assert.equal(s.daysWorked, 3);
  assert.ok(!/\d\s?%/.test(text), "no percentage of recorded time");
  assert.ok(pages(buf) >= 2, "numbers first, then the work");
  assert.ok(!buf.toString("latin1").includes("/Image"), "charts are drawn, not pictures");
  const ops = drawn(buf);
  assert.ok(ops.includes("0.125 0.345 0.239 rg"), "bars in #20583d");
  assert.ok((ops.match(/ c\b/g) || []).length > 20, "bars with rounded ends (curves)");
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
