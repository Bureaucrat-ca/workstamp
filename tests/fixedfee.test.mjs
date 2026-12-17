// Fixed-fee clients: a fee a year instead of a rate an hour (lib/book.mjs: feeLines). The fee math,
// the invoice (one fee line per month, then the work in hours, no amounts), the timesheet, and
// what earnings, the status line, the Overview and analytics count as unbilled (the fee accrued by
// day, less what is invoiced). Fixed clocks only.
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Invalid, checkUnpaid, feeLines, feeOf, parseClient, sumFee, unpaidRate } from "../lib/book.mjs";
import { makeDoc } from "../lib/paperwork.mjs";
import { invoiceText } from "../lib/documents.mjs";
import { earnings } from "../lib/earnings.mjs";
import { analytics } from "../lib/stats.mjs";
import { lineOf } from "../lib/statusline.mjs";
import { unzipText } from "./unzip.mjs";

const dir = mkdtempSync(join(tmpdir(), "ws-fixedfee-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const pdfText = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return execFileSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" }).replace(/[\s  ]+/g, " "); };

const RADIUM = { feePerYear: 400000, currency: "CAD", taxes: [{ name: "HST", rate: 13 }] };

// --- The fee ---------------------------------------------------------------------------------------

test("a full month is a twelfth of the year's fee, to the cent", () => {
  assert.deepEqual(feeLines(RADIUM, "2026-12-01", "2026-12-31"), [{ from: "2026-12-01", to: "2026-12-31", days: 31, of: 31, monthly: 400000 / 12, amount: 33333.33 }]);
  assert.equal(feeOf(RADIUM, "2026-12-01", "2026-12-31"), 33333.33);
  assert.equal(feeOf(RADIUM, "2026-11-01", "2026-11-30"), 33333.33, "every month the same, whatever its length");
});

test("a fee from Dec 15: 17/31 of December's fee", () => {
  const c = { ...RADIUM, feeFrom: "2026-12-15" };
  assert.deepEqual(feeLines(c, "2026-12-01", "2026-12-31").map((l) => [l.from, l.to, l.days, l.of, l.amount]), [["2026-12-15", "2026-12-31", 17, 31, 18279.57]]);
  assert.equal(feeOf(c, "2026-12-01", "2026-12-14"), 0, "nothing before it starts");
  assert.deepEqual(feeLines(c, "2026-12-01", "2026-12-14"), []);
});

test("a range across two months: one line per month, each prorated by its own days", () => {
  const lines = feeLines(RADIUM, "2026-11-16", "2026-12-14");
  assert.deepEqual(lines.map((l) => [l.from, l.to, l.days, l.of, l.amount]), [["2026-11-16", "2026-11-30", 15, 30, 16666.67], ["2026-12-01", "2026-12-14", 14, 31, 15053.76]]);
  assert.equal(feeOf(RADIUM, "2026-11-16", "2026-12-14"), 31720.43, "the sum of the lines");
});

test("cents: each month's line is rounded once, and the range is the sum of its lines", () => {
  const c = { feePerYear: 100000 };
  assert.equal(feeOf(c, "2026-12-01", "2026-12-01"), 268.82); // 8333.333… × 1/31 = 268.817…
  assert.equal(feeOf(c, "2026-12-01", "2026-12-02"), 537.63); // × 2/31 = 537.634…, not 2 × 268.82
  assert.equal(feeOf({ feePerYear: 1000 }, "2027-02-01", "2027-02-28"), 83.33);
  assert.equal(feeOf({ feePerYear: 1200 }, "2028-02-10", "2028-02-29"), 68.97); // 100 × 20/29, a leap year
});

test("a fee until a date: nothing after it", () => {
  const c = { ...RADIUM, feeUntil: "2026-12-20" };
  assert.deepEqual(feeLines(c, "2026-12-01", "2026-12-31").map((l) => [l.from, l.to, l.days, l.amount]), [["2026-12-01", "2026-12-20", 20, 21505.38]]);
  assert.equal(feeOf(c, "2027-01-01", "2027-01-31"), 0);
  assert.equal(feeOf({ ...c, feeFrom: "2026-12-10" }, "2026-12-01", "2026-12-31"), 11827.96, "both ends: Dec 10 to 20, 11/31");
});

test("a client with no fee has no fee lines; a per-hour client is not fixed-fee", () => {
  assert.deepEqual(feeLines({ rate: 100 }, "2026-12-01", "2026-12-31"), []);
  assert.equal(feeOf({ rate: 100 }, "2026-12-01", "2026-12-31"), null);
});

test("the client's fee fields: a year's fee, from and until dates, the invoice description (feeDescription, its old name, too); each cleared with null", () => {
  assert.deepEqual(parseClient({ feePerYear: 400000, feeFrom: "2026-12-15", feeUntil: "2027-12-14", invoiceDescription: "Consulting services" }), { feePerYear: 400000, feeFrom: "2026-12-15", feeUntil: "2027-12-14", invoiceDescription: "Consulting services" });
  assert.deepEqual(parseClient({ feeDescription: "Consulting services" }), { invoiceDescription: "Consulting services" });
  assert.deepEqual(parseClient({ feePerYear: null, feeFrom: null, feeUntil: null, invoiceDescription: null }), { feePerYear: null, feeFrom: null, feeUntil: null, invoiceDescription: null });
  assert.throws(() => parseClient({ feePerYear: -1 }), /feePerYear/);
  assert.throws(() => parseClient({ feeFrom: "Dec 15" }), /feeFrom/);
  assert.throws(() => parseClient({ feeUntil: "2026-02-30" }), /feeUntil/);
});

// --- The invoice -----------------------------------------------------------------------------------

const entry = (n, date, hours, description) => ({
  key: `s${n}|${date}`, kind: "recorded", date, start: `${date}T14:1${n}:00.000Z`, end: `${date}T16:4${n}:00.000Z`, session: `s${n}`, short: `s_00000${n}`, agent: "claude-code",
  recorded: hours - 0.1, hours, description, billable: true, edited: [], files: 3, head: "a".repeat(64),
});
const work = [entry(1, "2026-12-08", 3.5, "Moved the ranking job to the GPU pool"), entry(2, "2026-12-09", 4.25, "Cut the embedding service's memory in half")];
const me = { from: "Lena Ortiz Consulting", email: "lena@example.com", currency: "CAD", dueDays: 15, taxIds: [{ name: "Business number", number: "000000000" }, { name: "GST/HST", number: "000000000 RT0001" }] };
const periodOf = (from, to) => ({ from: new Date(`${from}T00:00:00`).toISOString(), until: new Date(new Date(`${to}T00:00:00`).getTime() + 864e5).toISOString(), first: from, last: to });
// The invoice's words and figures as its PDF writes them (lib/documents.mjs: invoiceText).
const words = (c, from, to, list = work) => invoiceText(invoice(c, from, to, list).invoice);
const invoice = (c, from, to, list = work) => makeDoc({ name: "Northwind", c, me: { ...me }, contractor: { name: me.from }, doc: "invoice", period: periodOf(from, to), list, number: "2027-0001", now: new Date("2027-01-04T12:00:00") });

test("the invoice of a full month: the fee line with its share, monthly fee and amount; no work (the timesheet's); HST 13 %; the total", () => {
  const out = invoice({ ...RADIUM, invoiceDescription: "Consulting services: backend and ML infrastructure engineering" }, "2026-12-01", "2026-12-31");
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["DESCRIPTION", "SHARE", "MONTHLY FEE", "AMOUNT", "Consulting services: backend and ML infrastructure", "engineering", "31/31", "$33,333.33",
    "Subtotal $33,333.33", "HST (13%) $4,333.33", "Total due (CAD) $37,666.66", "Business number: 000000000", "GST/HST: 000000000 RT0001"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!text.includes("December 1 to December 31, 2026"), "a fee line covering the service period doesn't repeat its dates");
  assert.ok(!text.includes("RATE"), "no rate column");
  for (const w of ["WORK", "Moved the ranking job", "Dec 8, 2026", "Hours"]) assert.ok(!text.includes(w), `no "${w}": the work is on the timesheet\n${text}`);
  assert.deepEqual([out.invoice.subtotal, out.invoice.taxes.map((t) => t.amount), out.invoice.total], [33333.33, [4333.33], 37666.66]);
  // Every line adds up: subtotal + HST = total.
  assert.equal(Math.round((out.invoice.subtotal + out.invoice.taxes[0].amount) * 100) / 100, out.invoice.total);
});

test("the owner's sample: Nov 16 to 30 at 400k a year is 15/30 of $33,333.33: 16,666.67 + HST 2,166.67 = 18,833.34", () => {
  const nov = [entry(1, "2026-11-18", 2, "Set up the training cluster")];
  const out = invoice(RADIUM, "2026-11-16", "2026-11-30", nov);
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["Professional services", "SERVICE PERIOD November 16, 2026 to November 30, 2026", "15/30", "$33,333.33", "$16,666.67", "Subtotal $16,666.67", "HST (13%) $2,166.67", "$18,833.34"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.deepEqual([out.invoice.subtotal, out.invoice.taxes[0].amount, out.invoice.total], [16666.67, 2166.67, 18833.34]);
});

test("a range across two months: one fee line per month; a fee from Dec 15 bills 17/31 of December", () => {
  const two = words(RADIUM, "2026-11-16", "2026-12-31", work);
  assert.deepEqual(two.fee.lines.map((l) => [l.dates, l.share, l.monthly, l.amount]), [["November 16 to November 30, 2026", "15/30", "$33,333.33", "$16,666.67"], ["December 1 to December 31, 2026", "31/31", "$33,333.33", "$33,333.33"]]);
  assert.deepEqual(two.totals, [["Subtotal", "$50,000.00"], ["HST (13%)", "$6,500.00"]], "no Hours row for a fixed fee");
  const late = invoice({ ...RADIUM, feeFrom: "2026-12-15" }, "2026-12-01", "2026-12-31");
  assert.equal(late.invoice.subtotal, 18279.57);
  assert.deepEqual(late.invoice.fee.map((l) => [l.from, l.to, l.days, l.of]), [["2026-12-15", "2026-12-31", 17, 31]]);
});

test("the invoice's words (invoiceText): the fee's table only, no work lines", () => {
  const v = words(RADIUM, "2026-12-01", "2026-12-31", work);
  assert.deepEqual(v.fee.head, { description: "Description", share: "Share", monthly: "Monthly fee (CAD)", amount: "Amount (CAD)" });
  assert.deepEqual([v.fee.label, v.lines], [undefined, []]);
  assert.equal(v.total[1], "$37,666.66");
});

test("in French: the fee's words and dates in the client's language", () => {
  const v = words({ ...RADIUM, locale: "fr-CA" }, "2026-11-16", "2026-12-31", [entry(1, "2026-11-18", 2, "x")]);
  assert.deepEqual(v.fee.head, { description: "Description", share: "Part", monthly: "Honoraires mensuels (CAD)", amount: "Montant (CAD)" });
  assert.equal(v.fee.lines[0].text, "Services professionnels");
  assert.equal(v.fee.lines[0].dates, "Du 16 novembre au 30 novembre 2026");
});

// --- The timesheet ------------------------------------------------------------------

test("the timesheet: hours on every row, no rate or amount column; the fee in its totals", () => {
  const out = makeDoc({ name: "Northwind", c: RADIUM, me: { ...me }, contractor: { name: me.from }, doc: "timesheet", period: periodOf("2026-12-01", "2026-12-31"), list: work, now: new Date("2027-01-04T12:00:00") });
  const sheet = unzipText(out.files[0][1], "xl/worksheets/sheet1.xml");
  const strings = sheet;
  assert.ok(!/>Rate</.test(strings) && !/>Amount</.test(strings), "no rate or amount heading");
  assert.match(strings, />Professional services</, "the fee under its invoice description");
  assert.match(sheet, /<v>33333\.33<\/v>/, "the fee among the totals");
  assert.match(sheet, /<v>7\.75<\/v>/, "the hours' total");
});

// --- Unbilled: the fee accrued by day, less what is invoiced ---------------------------------------

const rec = (key, client, date, hours, extra = {}) => ({ key, kind: "recorded", client, date, recorded: hours, hours, billable: true, ...extra });
const NOW = new Date("2026-12-14T15:00:00");
const entries = [rec("r1", "Northwind", "2026-12-02", 3), rec("r2", "Northwind", "2026-12-09", 2), rec("r3", "Northwind", "2026-12-14", 1.5), rec("s1", "Spotnana", "2026-12-14", 2)];
const clients = { Northwind: RADIUM, Spotnana: { rate: 100, currency: "CAD" } };

test("earnings: a fixed-fee client's unbilled amount is the fee accrued to today (14/31 on Dec 14); today is a day's fee; hours as ever", () => {
  const r = earnings({ entries, clients, settings: { currency: "CAD" }, documents: [], now: NOW });
  const c = r.clients.find((x) => x.client === "Northwind");
  assert.equal(c.billing, "fixed");
  assert.equal(c.rate, null);
  assert.deepEqual(c.today, { recorded: 1.5, billable: 1.5, amount: 1075.27 });
  assert.deepEqual(c.cycle.unbilled, { hours: 6.5, amount: 15053.76 });
  assert.equal(c.status, "ready");
  // One total per currency: the fee and the hourly client's work, both CAD.
  assert.equal(r.totals[0].cycle.unbilled, 15253.76);
  assert.equal(r.clients.find((x) => x.client === "Spotnana").billing, "hour");
});

test("earnings: days already invoiced are not unbilled again; an invoice made twice counts once", () => {
  const inv = { client: "Northwind", from: "2026-12-01", to: "2026-12-05", number: "2026-0007", entries: ["r1"], subtotal: 5376.34, total: 6075.26, currency: "CAD" };
  const r = earnings({ entries, clients, documents: [inv, { ...inv, made: "again" }], now: NOW });
  const c = r.clients.find((x) => x.client === "Northwind");
  assert.deepEqual(c.cycle.unbilled, { hours: 3.5, amount: 9677.42 }, "Dec 6 to 14: 9/31");
  assert.deepEqual(c.cycle.invoiced, { count: 1, amount: 5376.34 });
});

test("earnings: a fee starting mid-cycle accrues from its first day; hidden amounts stay hidden; currencies never added", () => {
  const late = earnings({ entries, clients: { Northwind: { ...RADIUM, feeFrom: "2026-12-10" } }, now: NOW }).clients[0];
  assert.equal(late.cycle.unbilled.amount, 5376.34, "Dec 10 to 14: 5/31");
  const hidden = earnings({ entries, clients, now: NOW, hide: true }).clients.find((x) => x.client === "Northwind");
  assert.deepEqual([hidden.today.amount, hidden.cycle.unbilled.amount], [null, null]);
  const usd = earnings({ entries, clients: { ...clients, Spotnana: { rate: 100, currency: "USD" } }, now: NOW });
  assert.deepEqual(usd.totals.map((t) => [t.currency, t.cycle.unbilled]), [["CAD", 15053.76], ["USD", 200]]);
});

test("earnings, the previous cycle: November's whole fee, less what is invoiced", () => {
  const r = earnings({ entries, clients, now: NOW, period: "previous" }).clients.find((x) => x.client === "Northwind");
  assert.equal(r.cycle.unbilled.amount, 33333.33);
});

test("the status line: a fixed-fee client's accrued fee is its unbilled amount, beside its hours", () => {
  const e = earnings({ entries, clients: { Northwind: RADIUM }, now: NOW });
  assert.equal(lineOf(e), "Today 1.5 h · $1,075.27 │ Dec 6.5 h · $15,053.76 unbilled");
  assert.equal(lineOf(e, { hide: true }), "Today 1.5 h · •••• │ Dec 6.5 h · •••• unbilled");
});

test("analytics: a fixed-fee client's earnings are the fee accrued so far, its projection the cycle's whole fee", () => {
  const a = analytics({ entries, clients, from: "2026-12-01", to: "2026-12-31", now: NOW });
  const c = a.cycle.find((x) => x.client === "Northwind");
  assert.deepEqual([c.amount, c.projected], [15053.76, 33333.33]);
  assert.equal(a.clients.find((x) => x.client === "Northwind").amount, 15053.76, "the range, up to today");
  assert.deepEqual(a.months[0].amounts, { CAD: 15253.76 });
});

// --- The fee is owed with or without work ----------------------------------------------------------

test("an invoice with no work: the fee line, no Work section, the totals; the timesheet has nothing to show", () => {
  const out = invoice(RADIUM, "2026-12-01", "2026-12-31", []);
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["MONTHLY FEE", "31/31", "$33,333.33", "Subtotal $33,333.33", "HST (13%) $4,333.33", "Total due (CAD) $37,666.66"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!text.includes("WORK") && !text.includes("HOURS"), `no Work section\n${text}`);
  assert.deepEqual([out.invoice.lines, out.invoice.total], [[], 37666.66]);
  for (const doc of ["timesheet"]) assert.equal(makeDoc({ name: "Northwind", c: RADIUM, me: { ...me }, contractor: { name: me.from }, doc, period: periodOf("2026-12-01", "2026-12-31"), list: [], now: new Date("2027-01-04T12:00:00") }).empty, true, doc);
  const v = words(RADIUM, "2026-12-01", "2026-12-31", []);
  assert.deepEqual([v.lines, v.fee.lines.length, v.total[1]], [[], 1, "$37,666.66"]);
  // A per-hour client with no work still has nothing to invoice.
  assert.equal(invoice({ rate: 100 }, "2026-12-01", "2026-12-31", []).empty, true);
});

test("earnings: a fixed-fee client with a fee earned and no work is ready to bill", () => {
  const c = earnings({ entries: [], clients: { Northwind: RADIUM }, now: NOW }).clients[0];
  assert.deepEqual([c.status, c.cycle.unbilled.hours, c.cycle.unbilled.amount], ["ready", 0, 15053.76]);
  assert.equal(earnings({ entries: [], clients: { Northwind: RADIUM }, now: NOW, hide: true }).clients[0].status, "ready", "hidden amounts: still ready");
});

// The API (on this computer's book; the account runs the same router) and scheduled delivery.
async function emptyBook() {
  const home = mkdtempSync(join(dir, "home-"));
  process.env.WORKSTUB_HOME = home;
  const { localBook } = await import("../lib/book-local.mjs");
  const { api } = await import("../lib/api.mjs");
  const handle = api(localBook(), { now: () => new Date("2027-01-04T12:00:00") });
  const call = async (method, path, body, query = {}) => handle(method, path, query, body);
  assert.equal((await call("PATCH", "/v1/settings", { name: "Lena Ortiz Consulting" })).status, 200);
  assert.equal((await call("PUT", "/v1/clients/Northwind", RADIUM)).status, 200);
  return call;
}

test("API: a month's fee is invoiced with no work; days already on an invoice are never billed again; made again, it keeps its number and fee", async () => {
  const call = await emptyBook();
  const dec = { client: "Northwind", from: "2026-12-01", to: "2026-12-31" };
  const preview = await call("POST", "/v1/documents", { ...dec, preview: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.deepEqual([preview.body.subtotal, preview.body.total], [33333.33, 37666.66]);
  const files = await call("POST", "/v1/documents", { ...dec, preview: "files" });
  assert.deepEqual([files.status, files.body.files.map((f) => f.name.split("-")[0])], [200, ["invoice"]], "only the invoice: no work for a timesheet");
  assert.ok(pdfText(Buffer.from(files.body.files[0].data, "base64")).includes("Total due (CAD) $37,666.66"));
  const made = await call("POST", "/v1/documents", dec);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual([made.body.document.subtotal, made.body.document.total, made.body.document.entries], [33333.33, 37666.66, []]);
  assert.match(made.body.document.number, /^\d{4}-\d{4}$/);
  // Days already invoiced: a second invoice over them bills nothing, so there is nothing to make.
  const again = await call("POST", "/v1/documents", { client: "Northwind", from: "2026-12-15", to: "2026-12-31" });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  const overlap = await call("POST", "/v1/documents", { client: "Northwind", from: "2026-12-16", to: "2027-01-31", preview: true });
  assert.equal(overlap.body.subtotal, 33333.33, "only January");
  const jan = pdfText(Buffer.from((await call("POST", "/v1/documents", { client: "Northwind", from: "2026-12-16", to: "2027-01-31", make: ["invoice"], preview: "files" })).body.files[0].data, "base64"));
  assert.ok(jan.includes("31/31") && !jan.includes("16/31"), `only January's fee line\n${jan}`);
  // The same invoice made again keeps its number and its own days' fee.
  const remade = await call("POST", "/v1/documents", dec);
  assert.deepEqual([remade.body.document.number, remade.body.document.subtotal], [made.body.document.number, 33333.33]);
});

test("scheduled delivery: a fixed-fee client's cycle is invoiced and emailed with no work; days invoiced before are left out", async () => {
  const home = mkdtempSync(join(dir, "home-"));
  process.env.WORKSTUB_HOME = home;
  const { createHash } = await import("node:crypto");
  const { records } = await import("../server/records.mjs");
  const { memoryBlobs, memoryStore } = await import("../server/fakes.mjs");
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  const store = memoryStore(), mails = [], clock = { now: 0 };
  const rec = records({ store, blobs: memoryBlobs(), mail: async (to, subject, text, attachments = []) => { mails.push({ to, subject, attachments }); }, now: () => clock.now, sign: () => "x", signBytes: () => "x".repeat(86), stamp: async () => null, bad: (m) => new Error(m) });
  // Opened in December; Dec 1 to 15 already invoiced by hand.
  await store.put(`acct#${sha("maya@example.com")}`, { email: "maya@example.com", devices: {}, ledger: {}, config: { clients: { Northwind: { opened: "2026-12-02T15:00:00Z", ...RADIUM, cycle: "month" } }, profile: { from: "Maya Lindqvist", tz: "America/Toronto" }, adjustments: {}, manual: {}, assignments: {}, updated: "2026-12-01T00:00:00Z" },
    documents: [{ id: "d1", made: "2026-12-16T12:00:00Z", client: "Northwind", from: "2026-12-01", to: "2026-12-15", number: "2026-0001", entries: [], subtotal: 16129.03, total: 18225.80, currency: "CAD" }] });
  clock.now = Date.parse("2027-01-01T13:00:00Z");
  await rec.deliver("maya@example.com");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].subject, "Northwind · December · $19,440.86", "Dec 16 to 31: 16/31 = 17,204.30, HST 2,236.56");
  assert.deepEqual(mails[0].attachments.map((a) => a.name.split("-")[0]), ["invoice"]);
  const a = await store.get(`acct#${sha("maya@example.com")}`);
  assert.deepEqual(a.documents.at(-1).subtotal, 17204.3);
  // Run again: nothing more.
  await rec.deliver("maya@example.com");
  assert.equal(mails.length, 1);
});

// --- Unpaid time: hours off a fixed fee (the owner's rule, 2026-12-15) ------------------------------
// Each unpaid hour is deducted at feePerYear / (52 × hoursPerWeek), the same in every month; one
// line per date under its month's fee line, each rounded to the cent; a month's deductions never
// more than its fee line. Stored on the client (unpaid: [{ date, hours, note? }]), never work.
const OFF = [{ date: "2026-12-12", hours: 4, note: "Friday afternoon" }, { date: "2026-12-18", hours: 8 }];
const RADIUM_OFF = { ...RADIUM, unpaid: OFF };

test("unpaid time: deducted at feePerYear / (52 × hoursPerWeek): 400000 / 2080 = 192.3077 an hour; 40 h a week by default", () => {
  assert.equal(Math.round(unpaidRate(RADIUM) * 10000) / 10000, 192.3077);
  assert.equal(unpaidRate({ ...RADIUM, hoursPerWeek: 40 }), unpaidRate(RADIUM));
  assert.equal(Math.round(unpaidRate({ ...RADIUM, hoursPerWeek: 37.5 }) * 10000) / 10000, 205.1282);
});

test("unpaid time: Dec 2026's fee 33,333.33; 4 h on Dec 12 is −769.23 and 8 h −1,538.46, one line each under the month's fee line", () => {
  const [dec] = feeLines(RADIUM_OFF, "2026-12-01", "2026-12-31");
  assert.equal(dec.amount, 33333.33, "the fee line itself is unchanged");
  assert.deepEqual(dec.unpaid, [{ date: "2026-12-12", hours: 4, amount: 769.23 }, { date: "2026-12-18", hours: 8, amount: 1538.46 }]);
  assert.equal(sumFee([dec]), 31025.64, "33,333.33 − 769.23 − 1,538.46");
  assert.equal(feeOf(RADIUM_OFF, "2026-12-01", "2026-12-31"), 31025.64);
  assert.equal(feeOf({ ...RADIUM, unpaid: [{ date: "2026-12-12", hours: 8 }] }, "2026-12-01", "2026-12-31"), 31794.87, "33,333.33 − 1,538.46");
});

test("unpaid time: the same rate in every month, whatever its length; only dates in the fee lines' days are deducted", () => {
  const c = { ...RADIUM, unpaid: [{ date: "2027-02-05", hours: 4 }, { date: "2026-11-30", hours: 4 }] };
  assert.deepEqual(feeLines(c, "2027-02-01", "2027-02-28")[0].unpaid, [{ date: "2027-02-05", hours: 4, amount: 769.23 }], "February: 769.23 too");
  assert.equal(feeLines(c, "2026-12-01", "2026-12-31")[0].unpaid, undefined, "Nov 30 is not on December's invoice");
  assert.deepEqual(feeLines(c, "2026-11-16", "2026-12-31").map((l) => l.unpaid?.length ?? 0), [1, 0], "Nov 30 under November's line");
});

test("unpaid time: a month's deductions never exceed its fee line: clamped, the latest dates first", () => {
  // Fee from Dec 30: 2/31 of 33,333.33 = 2,150.54; two full days off are 3,076.92.
  const c = { ...RADIUM, feeFrom: "2026-12-30", unpaid: [{ date: "2026-12-30", hours: 8 }, { date: "2026-12-31", hours: 8 }] };
  const [dec] = feeLines(c, "2026-12-01", "2026-12-31");
  assert.equal(dec.amount, 2150.54);
  assert.deepEqual(dec.unpaid, [{ date: "2026-12-30", hours: 8, amount: 1538.46 }, { date: "2026-12-31", hours: 8, amount: 612.08, clamped: true }]);
  assert.equal(sumFee([dec]), 0, "the month comes to nothing, never less");
  // A day's fee (1,075.27 in December) less a full day off: 0, never negative.
  assert.equal(feeOf({ ...RADIUM, unpaid: [{ date: "2026-12-14", hours: 8 }] }, "2026-12-14", "2026-12-14"), 0);
  assert.equal(feeOf({ ...RADIUM, unpaid: [{ date: "2026-12-14", hours: 4 }] }, "2026-12-14", "2026-12-14"), 306.04, "1,075.27 − 769.23");
});

test("the client's unpaid time and hours a week: checked as they come in; null clears them", () => {
  assert.deepEqual(parseClient({ hoursPerWeek: 37.5, unpaid: [{ date: "2026-12-18", hours: 8 }, { date: "2026-12-12", hours: 4, note: " Friday afternoon " }] }),
    { hoursPerWeek: 37.5, unpaid: [{ date: "2026-12-12", hours: 4, note: "Friday afternoon" }, { date: "2026-12-18", hours: 8 }] }, "in date order, notes trimmed");
  assert.deepEqual(parseClient({ hoursPerWeek: null, unpaid: null }), { hoursPerWeek: null, unpaid: null });
  assert.deepEqual(parseClient({ unpaid: [] }), { unpaid: null }, "an empty list clears it");
  for (const h of [0, 0.5, 81, "40"]) assert.throws(() => parseClient({ hoursPerWeek: h }), /hoursPerWeek must be a number from 1 to 80/, String(h));
  assert.throws(() => parseClient({ unpaid: [{ date: "2026-12-12", hours: 0 }] }), /hours/);
  assert.throws(() => parseClient({ unpaid: [{ date: "2026-12-12", hours: 25 }] }), /hours/);
  assert.throws(() => parseClient({ unpaid: [{ date: "2026-02-30", hours: 4 }] }), /date/);
  assert.throws(() => parseClient({ unpaid: [{ date: "2026-12-12", hours: 4, note: "x".repeat(201) }] }), /note/);
  assert.throws(() => parseClient({ unpaid: [{ date: "2026-12-12", hours: 4 }, { date: "2026-12-12", hours: 2 }] }), /once/);
  assert.throws(() => parseClient({ unpaid: [{ date: "2026-12-12", hours: 4, why: "x" }] }), /unknown field/);
});

test("unpaid time outside the fee's dates, or for a client billed per hour, is refused", () => {
  assert.doesNotThrow(() => checkUnpaid({ ...RADIUM, feeFrom: "2026-12-01", feeUntil: "2026-12-31", unpaid: OFF }));
  assert.throws(() => checkUnpaid({ ...RADIUM, feeFrom: "2026-12-15", unpaid: OFF }), (e) => e instanceof Invalid && /2026-12-12 is outside the fee's dates/.test(e.message));
  assert.throws(() => checkUnpaid({ ...RADIUM, feeUntil: "2026-12-15", unpaid: OFF }), /2026-12-18 is outside the fee's dates/);
  assert.throws(() => checkUnpaid({ rate: 100, unpaid: OFF }), /fixed-fee/);
});

test("the invoice: a line per unpaid date under its month's fee line; HST 13 % on the reduced subtotal", () => {
  const out = invoice(RADIUM_OFF, "2026-12-01", "2026-12-31");
  assert.deepEqual([out.invoice.subtotal, out.invoice.taxes[0].amount, out.invoice.total], [31025.64, 4033.33, 35058.97], "31,025.64 × 13 % = 4,033.33");
  const v = words(RADIUM_OFF, "2026-12-01", "2026-12-31");
  assert.deepEqual(v.fee.lines.map((l) => [l.text, l.share, l.amount]), [["Professional services", "31/31", "$33,333.33"], ["Unpaid time · Dec 12 · 4.00 h", "", "−$769.23"], ["Unpaid time · Dec 18 · 8.00 h", "", "−$1,538.46"]]);
  assert.deepEqual(v.totals, [["Subtotal", "$31,025.64"], ["HST (13%)", "$4,033.33"]]);
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  // The PDF's fonts have no minus sign: it is printed as an en dash.
  for (const w of ["Unpaid time · Dec 12 · 4.00 h –$769.23", "Unpaid time · Dec 18 · 8.00 h –$1,538.46", "Subtotal $31,025.64", "HST (13%) $4,033.33", "Total due (CAD) $35,058.97"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!text.includes("Friday afternoon"), "the note is yours, not the client's");
  assert.deepEqual(out.invoice.fee[0].unpaid, [{ date: "2026-12-12", hours: 4, amount: 769.23 }, { date: "2026-12-18", hours: 8, amount: 1538.46 }], "kept in the invoice's data");
});

test("the invoice's unpaid lines in French and Spanish", () => {
  const fr = words({ ...RADIUM_OFF, locale: "fr-CA" }, "2026-12-01", "2026-12-31");
  assert.deepEqual(fr.fee.lines.slice(1).map((l) => [l.text, l.amount]), [["Temps non rémunéré · 12 déc. · 4,00 h", "−769,23\u00a0$"], ["Temps non rémunéré · 18 déc. · 8,00 h", "−1\u00a0538,46\u00a0$"]]);
  const es = words({ ...RADIUM_OFF, locale: "es-MX" }, "2026-12-01", "2026-12-31");
  assert.deepEqual(es.fee.lines.slice(1).map((l) => l.text), ["Tiempo no remunerado · 12 dic · 4.00 h", "Tiempo no remunerado · 18 dic · 8.00 h"]);
});

test("the timesheet: the unpaid time under the fee, never among the work's hours", () => {
  const out = makeDoc({ name: "Northwind", c: RADIUM_OFF, me: { ...me }, contractor: { name: me.from }, doc: "timesheet", period: periodOf("2026-12-01", "2026-12-31"), list: work, now: new Date("2027-01-04T12:00:00") });
  const sheet = unzipText(out.files[0][1], "xl/worksheets/sheet1.xml");
  assert.match(sheet, /<v>33333\.33<\/v>/, "the fee");
  assert.match(sheet, />Unpaid time</);
  assert.match(sheet, /<v>-2307\.69<\/v>/, "less the unpaid time");
  assert.match(sheet, /<v>7\.75<\/v>/, "the work's hours as they were");
});

const OFF_NOW = [{ date: "2026-12-12", hours: 4 }, { date: "2026-12-18", hours: 8 }];
test("earnings: unbilled is the fee accrued to today less the unpaid time on or before today; never work hours", () => {
  const r = earnings({ entries, clients: { ...clients, Northwind: { ...RADIUM, unpaid: OFF_NOW } }, documents: [], now: NOW });
  const c = r.clients.find((x) => x.client === "Northwind");
  assert.deepEqual(c.cycle.unbilled, { hours: 6.5, amount: 14284.53 }, "15,053.76 − 769.23; Dec 18 is still to come");
  assert.deepEqual([c.cycle.billable, c.today.billable], [6.5, 1.5], "unpaid time is never hours");
});

test("earnings and the status line: today is the day's fee less today's unpaid time, never below 0", () => {
  const half = earnings({ entries, clients: { Northwind: { ...RADIUM, unpaid: [{ date: "2026-12-14", hours: 4 }] } }, now: NOW });
  assert.equal(half.clients[0].today.amount, 306.04);
  assert.equal(lineOf(half), "Today 1.5 h · $306.04 │ Dec 6.5 h · $14,284.53 unbilled");
  const full = earnings({ entries: entries.filter((e) => e.date !== "2026-12-14"), clients: { Northwind: { ...RADIUM, unpaid: [{ date: "2026-12-14", hours: 8 }] } }, now: NOW });
  assert.equal(full.clients[0].today.amount, 0);
  assert.equal(lineOf(full), "Today 0 h │ Dec 5 h · $13,515.30 unbilled", "a day off: no money today, none taken away");
});

test("analytics: earned so far less the unpaid time to today; the projection less all the cycle's unpaid time", () => {
  const a = analytics({ entries, clients: { ...clients, Northwind: { ...RADIUM, unpaid: OFF_NOW } }, from: "2026-12-01", to: "2026-12-31", now: NOW });
  const c = a.cycle.find((x) => x.client === "Northwind");
  assert.deepEqual([c.amount, c.projected, c.hours], [14284.53, 31025.64, 6.5]);
});

// --- Unpaid time through the API and the agent ------------------------------------------------------
test("API: unpaid time is added, listed and removed for a client, one per date; outside the fee's dates or per hour, refused", async () => {
  const call = await emptyBook();
  assert.equal((await call("PUT", "/v1/clients/Northwind", { feeFrom: "2026-12-01", feeUntil: "2027-11-30" })).status, 200);
  const add = await call("POST", "/v1/clients/Northwind/unpaid", { date: "2026-12-11", hours: 4, note: "Friday afternoon" });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.deepEqual(add.body, { date: "2026-12-11", hours: 4, note: "Friday afternoon", amount: 769.23, invoice: null, pending: false });
  // The same date again: its hours replaced, not added.
  assert.equal((await call("POST", "/v1/clients/Northwind/unpaid", { date: "2026-12-11", hours: 8 })).body.amount, 1538.46);
  await call("POST", "/v1/clients/Northwind/unpaid", { date: "2026-12-04", hours: 2 });
  const list = await call("GET", "/v1/clients/Northwind/unpaid");
  assert.deepEqual(list.body.unpaid.map((u) => [u.date, u.hours, u.note]), [["2026-12-04", 2, undefined], ["2026-12-11", 8, undefined]], "in date order; the note went with the hours it was given with");
  assert.deepEqual([list.body.hoursPerWeek, list.body.rate], [40, 192.31]);
  assert.deepEqual((await call("GET", "/v1/clients/Northwind")).body.unpaid, [{ date: "2026-12-04", hours: 2 }, { date: "2026-12-11", hours: 8 }], "kept on the client");
  assert.deepEqual((await call("DELETE", "/v1/clients/Northwind/unpaid/2026-12-04")).body, { deleted: "2026-12-04", invoice: null, pending: false });
  assert.equal((await call("DELETE", "/v1/clients/Northwind/unpaid/2026-12-04")).status, 404);
  // Refused at entry: outside the fee's dates, a per-hour client, a client that isn't there, bad hours.
  for (const [body, why] of [[{ date: "2026-11-30", hours: 4 }, /outside the fee's dates/], [{ date: "2027-12-01", hours: 4 }, /outside the fee's dates/], [{ date: "2026-12-11", hours: 0 }, /hours/], [{ date: "2026-12-11", hours: 4, extra: 1 }, /unknown field/]]) {
    const r = await call("POST", "/v1/clients/Northwind/unpaid", body);
    assert.deepEqual([r.status, why.test(r.body.error)], [400, true], JSON.stringify([body, r.body]));
  }
  assert.equal((await call("PUT", "/v1/clients/Northwind", { unpaid: [{ date: "2026-11-30", hours: 4 }] })).status, 400, "the whole list is checked the same way");
  assert.equal((await call("PUT", "/v1/clients/Hourly", { rate: 100 })).status, 200);
  assert.match((await call("POST", "/v1/clients/Hourly/unpaid", { date: "2026-12-11", hours: 4 })).body.error, /fixed-fee/);
  assert.equal((await call("POST", "/v1/clients/Nobody/unpaid", { date: "2026-12-11", hours: 4 })).status, 404);
  // Never work: not an entry, not hours.
  assert.deepEqual((await call("GET", "/v1/entries", undefined, { from: "2026-12-01", to: "2026-12-31" })).body.entries, []);
  // hoursPerWeek sets the rate: 20 h a week makes an hour 384.62.
  await call("PUT", "/v1/clients/Northwind", { hoursPerWeek: 20 });
  assert.equal((await call("GET", "/v1/clients/Northwind/unpaid")).body.unpaid[0].amount, 3076.92, "8 h × 400000 / 1040");
  assert.equal((await call("PUT", "/v1/clients/Northwind", { hoursPerWeek: 81 })).status, 400);
});

test("API: an invoiced month keeps its invoice; unpaid time added to it is pending until the invoice is reissued", async () => {
  const call = await emptyBook();
  const dec = { client: "Northwind", from: "2026-12-01", to: "2026-12-31" };
  await call("POST", "/v1/clients/Northwind/unpaid", { date: "2026-12-18", hours: 8 });
  const made = (await call("POST", "/v1/documents", dec)).body.document;
  assert.deepEqual([made.subtotal, made.unpaid], [31794.87, { "2026-12-18": 8 }], "33,333.33 − 1,538.46; what it deducted is kept with it");
  assert.equal((await call("GET", "/v1/documents")).body.documents[0].pending, undefined, "as made: nothing pending");
  // Friday afternoon off, after the invoice was made: the invoice doesn't change.
  const late = await call("POST", "/v1/clients/Northwind/unpaid", { date: "2026-12-11", hours: 4 });
  assert.deepEqual([late.body.invoice?.number, late.body.pending], [made.number, true]);
  const listed = (await call("GET", "/v1/documents")).body.documents;
  assert.deepEqual(listed.map((d) => [d.number, d.subtotal, d.pending]), [[made.number, 31794.87, true]], "the same invoice, pending");
  assert.deepEqual((await call("GET", "/v1/clients/Northwind/unpaid")).body.unpaid.map((u) => [u.date, u.pending]), [["2026-12-11", true], ["2026-12-18", false]]);
  assert.equal((await call("POST", "/v1/documents", { ...dec, preview: true })).body.subtotal, 31025.64, "made again (its number), it would deduct both");
  // Reissued: deducted, no longer pending.
  const again = await call("POST", `/v1/documents/${made.id}/reissue`);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual([again.body.document.number, again.body.document.subtotal, again.body.document.total, again.body.document.unpaid], [made.number, 31025.64, 35058.97, { "2026-12-11": 4, "2026-12-18": 8 }]);
  assert.deepEqual((await call("GET", "/v1/documents")).body.documents.map((d) => d.pending), [undefined, undefined], "the reissue, and the issue it replaced");
  // Removed from an invoiced month: pending again, until reissued.
  assert.deepEqual((await call("DELETE", "/v1/clients/Northwind/unpaid/2026-12-11")).body, { deleted: "2026-12-11", invoice: { id: again.body.document.id, number: made.number }, pending: true });
  assert.equal((await call("GET", "/v1/documents")).body.documents[0].pending, true);
  assert.equal((await call("POST", `/v1/documents/${again.body.document.id}/reissue`)).body.document.subtotal, 31794.87);
  assert.equal((await call("GET", "/v1/documents")).body.documents[0].pending, undefined);
});

test("MCP: \"I took Friday afternoon off unpaid\": add_unpaid_time with the client, the date and 4 h; listed, then removed", async () => {
  const call = await emptyBook();
  const { mcpResponse } = await import("../server/mcp.mjs");
  const run = async (method, path, query, body) => { const r = await call(method, path, body, query); if (r.status !== 200) throw new Error(r.body.error); return r.body; };
  let id = 0;
  const tool = async (name, args = {}) => {
    const req = new Request("http://x/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }) });
    const { result, error } = await (await mcpResponse(req, run)).json();
    return error || result.isError ? { error: error?.message ?? result.content[0].text } : JSON.parse(result.content[0].text);
  };
  assert.deepEqual(await tool("add_unpaid_time", { client: "Northwind", date: "2026-12-11", hours: 4, note: "Friday afternoon" }), { date: "2026-12-11", hours: 4, note: "Friday afternoon", amount: 769.23, invoice: null, pending: false });
  assert.deepEqual((await tool("list_unpaid_time", { client: "Northwind" })).unpaid.map((u) => [u.date, u.hours, u.amount]), [["2026-12-11", 4, 769.23]]);
  assert.equal((await tool("update_client", { name: "Northwind", hoursPerWeek: 37.5 })).hoursPerWeek, 37.5);
  assert.deepEqual(await tool("remove_unpaid_time", { client: "Northwind", date: "2026-12-11" }), { deleted: "2026-12-11", invoice: null, pending: false });
  assert.match((await tool("add_unpaid_time", { client: "Northwind", date: "2026-12-11", hours: 25 })).error, /24|hours/);
});

test("scheduled delivery: the cycle's invoice deducts its unpaid time and keeps what it deducted, so nothing shows as pending", async () => {
  const home = mkdtempSync(join(dir, "home-"));
  process.env.WORKSTUB_HOME = home;
  const { createHash } = await import("node:crypto");
  const { records } = await import("../server/records.mjs");
  const { memoryBlobs, memoryStore } = await import("../server/fakes.mjs");
  const { unpaidState } = await import("../lib/book.mjs");
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  const store = memoryStore(), mails = [], clock = { now: 0 };
  const rec = records({ store, blobs: memoryBlobs(), mail: async (to, subject) => { mails.push(subject); }, now: () => clock.now, sign: () => "x", signBytes: () => "x".repeat(86), stamp: async () => null, bad: (m) => new Error(m) });
  const c = { opened: "2026-12-02T15:00:00Z", ...RADIUM, cycle: "month", unpaid: [{ date: "2026-12-18", hours: 8 }] };
  await store.put(`acct#${sha("maya@example.com")}`, { email: "maya@example.com", devices: {}, ledger: {}, config: { clients: { Northwind: c }, profile: { from: "Maya Lindqvist", tz: "America/Toronto" }, adjustments: {}, manual: {}, assignments: {}, updated: "2026-12-01T00:00:00Z" },
    documents: [{ id: "d1", made: "2026-12-16T12:00:00Z", client: "Northwind", from: "2026-12-01", to: "2026-12-15", number: "2026-0001", entries: [], subtotal: 16129.03, total: 18225.80, currency: "CAD" }] });
  clock.now = Date.parse("2027-01-01T13:00:00Z");
  await rec.deliver("maya@example.com");
  assert.deepEqual(mails, ["Northwind · December · $17,702.40"], "Dec 16 to 31: 17,204.30 − 1,538.46 = 15,665.84, HST 2,036.56");
  const a = await store.get(`acct#${sha("maya@example.com")}`);
  assert.deepEqual([a.documents.at(-1).subtotal, a.documents.at(-1).unpaid], [15665.84, { "2026-12-18": 8 }]);
  assert.equal(unpaidState(c, "Northwind", a.documents).pending.size, 0);
});
