// Fixed-fee clients: a fee a year instead of a rate an hour (lib/book.mjs: feeLines). The fee math,
// the invoice (one fee line per month, then the work in hours, no amounts), the timesheet, and
// what earnings, the status line, the Overview and analytics count as unbilled (the fee accrued by
// day, less what is invoiced). Fixed clocks only.
process.env.TZ = "America/Toronto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { feeLines, feeOf, parseClient } from "../lib/book.mjs";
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

test("the client's fee fields: a year's fee, from and until dates, a description; each cleared with null", () => {
  assert.deepEqual(parseClient({ feePerYear: 400000, feeFrom: "2026-12-15", feeUntil: "2027-12-14", feeDescription: "Consulting services" }), { feePerYear: 400000, feeFrom: "2026-12-15", feeUntil: "2027-12-14", feeDescription: "Consulting services" });
  assert.deepEqual(parseClient({ feePerYear: null, feeFrom: null, feeUntil: null, feeDescription: null }), { feePerYear: null, feeFrom: null, feeUntil: null, feeDescription: null });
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
const invoice = (c, from, to, list = work) => makeDoc({ name: "Radium", c, me: { ...me }, contractor: { name: me.from }, doc: "invoice", period: periodOf(from, to), list, number: "2027-0001", now: new Date("2027-01-04T12:00:00") });

test("the invoice of a full month: the fee line with its share, monthly fee and amount; the work in hours, no amounts; HST 13 %; the total", () => {
  const out = invoice({ ...RADIUM, feeDescription: "Consulting services: backend and ML infrastructure engineering" }, "2026-12-01", "2026-12-31");
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["DESCRIPTION", "SHARE", "MONTHLY FEE", "AMOUNT", "Consulting services: backend and ML infrastructure", "engineering", "31/31", "$33,333.33",
    "WORK", "Dec 8, 2026", "Moved the ranking job to the GPU pool", "3.50", "Dec 9, 2026", "4.25",
    "Hours 7.75", "Subtotal $33,333.33", "HST (13%) $4,333.33", "Total due (CAD) $37,666.66", "Business number: 000000000", "GST/HST: 000000000 RT0001"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!text.includes("December 1 to December 31, 2026"), "a fee line covering the service period doesn't repeat its dates");
  assert.ok(!text.includes("RATE"), "no rate column");
  assert.ok(text.indexOf("MONTHLY FEE") < text.indexOf("WORK") && text.indexOf("WORK") < text.indexOf("Moved the ranking job"), `the fee first, then the work under its heading\n${text}`);
  // No amount on a task line: between the first task and the subtotal, only hours.
  const tasks = text.slice(text.indexOf("Moved the ranking job"), text.indexOf("Subtotal"));
  assert.doesNotMatch(tasks, /\$/, `no money on the task lines\n${tasks}`);
  assert.deepEqual([out.invoice.subtotal, out.invoice.taxes.map((t) => t.amount), out.invoice.total], [33333.33, [4333.33], 37666.66]);
  // Every line adds up: subtotal + HST = total.
  assert.equal(Math.round((out.invoice.subtotal + out.invoice.taxes[0].amount) * 100) / 100, out.invoice.total);
});

test("the owner's sample: Nov 16 to 30 at 400k a year is 15/30 of $33,333.33: 16,666.67 + HST 2,166.67 = 18,833.34", () => {
  const nov = [entry(1, "2026-11-18", 2, "Set up the training cluster")];
  const out = invoice(RADIUM, "2026-11-16", "2026-11-30", nov);
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["Fixed fee", "SERVICE PERIOD November 16, 2026 to November 30, 2026", "15/30", "$33,333.33", "$16,666.67", "Subtotal $16,666.67", "HST (13%) $2,166.67", "$18,833.34"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.deepEqual([out.invoice.subtotal, out.invoice.taxes[0].amount, out.invoice.total], [16666.67, 2166.67, 18833.34]);
});

test("a range across two months: one fee line per month; a fee from Dec 15 bills 17/31 of December", () => {
  const two = words(RADIUM, "2026-11-16", "2026-12-31", work);
  assert.deepEqual(two.fee.lines.map((l) => [l.dates, l.share, l.monthly, l.amount]), [["November 16 to November 30, 2026", "15/30", "$33,333.33", "$16,666.67"], ["December 1 to December 31, 2026", "31/31", "$33,333.33", "$33,333.33"]]);
  assert.deepEqual(two.totals, [["Hours", "7.75"], ["Subtotal", "$50,000.00"], ["HST (13%)", "$6,500.00"]]);
  const late = invoice({ ...RADIUM, feeFrom: "2026-12-15" }, "2026-12-01", "2026-12-31");
  assert.equal(late.invoice.subtotal, 18279.57);
  assert.deepEqual(late.invoice.fee.map((l) => [l.from, l.to, l.days, l.of]), [["2026-12-15", "2026-12-31", 17, 31]]);
});

test("the preview's words are the PDF's: fee lines, the work heading, task lines without amounts (invoiceText)", () => {
  const v = words(RADIUM, "2026-12-01", "2026-12-31", work);
  assert.deepEqual(v.fee.head, { description: "Description", share: "Share", monthly: "Monthly fee", amount: "Amount" });
  assert.equal(v.fee.label, "Work");
  assert.deepEqual(v.head, { date: "Date", description: "Description", hours: "Hours" });
  for (const l of v.lines) assert.deepEqual(Object.keys(l).filter((k) => k === "rate" || k === "amount"), []);
  assert.equal(v.total[1], "$37,666.66");
});

test("in French: the fee's words and dates in the client's language", () => {
  const v = words({ ...RADIUM, locale: "fr-CA" }, "2026-11-16", "2026-12-31", [entry(1, "2026-11-18", 2, "x")]);
  assert.deepEqual(v.fee.head, { description: "Description", share: "Part", monthly: "Honoraires mensuels", amount: "Montant" });
  assert.equal(v.fee.lines[0].text, "Honoraires fixes");
  assert.equal(v.fee.lines[0].dates, "Du 16 novembre au 30 novembre 2026");
  assert.equal(v.fee.label, "Travaux");
});

// --- The timesheet and the report ------------------------------------------------------------------

test("the timesheet: hours on every row, no rate or amount column; the fee in its totals", () => {
  const out = makeDoc({ name: "Radium", c: RADIUM, me: { ...me }, contractor: { name: me.from }, doc: "timesheet", period: periodOf("2026-12-01", "2026-12-31"), list: work, now: new Date("2027-01-04T12:00:00") });
  const sheet = unzipText(out.files[0][1], "xl/worksheets/sheet1.xml");
  const strings = sheet;
  assert.ok(!/>Rate</.test(strings) && !/>Amount</.test(strings), "no rate or amount heading");
  assert.match(strings, />Fixed fee</);
  assert.match(sheet, /<v>33333\.33<\/v>/, "the fee among the totals");
  assert.match(sheet, /<v>7\.75<\/v>/, "the hours' total");
});

// --- Unbilled: the fee accrued by day, less what is invoiced ---------------------------------------

const rec = (key, client, date, hours, extra = {}) => ({ key, kind: "recorded", client, date, recorded: hours, hours, billable: true, ...extra });
const NOW = new Date("2026-12-14T15:00:00");
const entries = [rec("r1", "Radium", "2026-12-02", 3), rec("r2", "Radium", "2026-12-09", 2), rec("r3", "Radium", "2026-12-14", 1.5), rec("s1", "Spotnana", "2026-12-14", 2)];
const clients = { Radium: RADIUM, Spotnana: { rate: 100, currency: "CAD" } };

test("earnings: a fixed-fee client's unbilled amount is the fee accrued to today (14/31 on Dec 14); today is a day's fee; hours as ever", () => {
  const r = earnings({ entries, clients, settings: { currency: "CAD" }, documents: [], now: NOW });
  const c = r.clients.find((x) => x.client === "Radium");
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
  const inv = { client: "Radium", from: "2026-12-01", to: "2026-12-05", number: "2026-0007", entries: ["r1"], subtotal: 5376.34, total: 6075.26, currency: "CAD" };
  const r = earnings({ entries, clients, documents: [inv, { ...inv, made: "again" }], now: NOW });
  const c = r.clients.find((x) => x.client === "Radium");
  assert.deepEqual(c.cycle.unbilled, { hours: 3.5, amount: 9677.42 }, "Dec 6 to 14: 9/31");
  assert.deepEqual(c.cycle.invoiced, { count: 1, amount: 5376.34 });
});

test("earnings: a fee starting mid-cycle accrues from its first day; hidden amounts stay hidden; currencies never added", () => {
  const late = earnings({ entries, clients: { Radium: { ...RADIUM, feeFrom: "2026-12-10" } }, now: NOW }).clients[0];
  assert.equal(late.cycle.unbilled.amount, 5376.34, "Dec 10 to 14: 5/31");
  const hidden = earnings({ entries, clients, now: NOW, hide: true }).clients.find((x) => x.client === "Radium");
  assert.deepEqual([hidden.today.amount, hidden.cycle.unbilled.amount], [null, null]);
  const usd = earnings({ entries, clients: { ...clients, Spotnana: { rate: 100, currency: "USD" } }, now: NOW });
  assert.deepEqual(usd.totals.map((t) => [t.currency, t.cycle.unbilled]), [["CAD", 15053.76], ["USD", 200]]);
});

test("earnings, the previous cycle: November's whole fee, less what is invoiced", () => {
  const r = earnings({ entries, clients, now: NOW, period: "previous" }).clients.find((x) => x.client === "Radium");
  assert.equal(r.cycle.unbilled.amount, 33333.33);
});

test("the status line: a fixed-fee client's accrued fee is its unbilled amount, beside its hours", () => {
  const e = earnings({ entries, clients: { Radium: RADIUM }, now: NOW });
  assert.equal(lineOf(e), "Today 1.5 h · $1,075.27 │ Dec 6.5 h · $15,053.76 unbilled");
  assert.equal(lineOf(e, { hide: true }), "Today 1.5 h · •••• │ Dec 6.5 h · •••• unbilled");
});

test("analytics: a fixed-fee client's earnings are the fee accrued so far, its projection the cycle's whole fee", () => {
  const a = analytics({ entries, clients, from: "2026-12-01", to: "2026-12-31", now: NOW });
  const c = a.cycle.find((x) => x.client === "Radium");
  assert.deepEqual([c.amount, c.projected], [15053.76, 33333.33]);
  assert.equal(a.clients.find((x) => x.client === "Radium").amount, 15053.76, "the range, up to today");
  assert.deepEqual(a.months[0].amounts, { CAD: 15253.76 });
});

// --- The fee is owed with or without work ----------------------------------------------------------

test("an invoice with no work: the fee line, no Work section, the totals; the timesheet and report have nothing to show", () => {
  const out = invoice(RADIUM, "2026-12-01", "2026-12-31", []);
  const text = pdfText(out.files.find(([n]) => n.endsWith(".pdf"))[1]);
  for (const w of ["MONTHLY FEE", "31/31", "$33,333.33", "Subtotal $33,333.33", "HST (13%) $4,333.33", "Total due (CAD) $37,666.66"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!text.includes("WORK") && !text.includes("HOURS"), `no Work section\n${text}`);
  assert.deepEqual([out.invoice.lines, out.invoice.total], [[], 37666.66]);
  for (const doc of ["timesheet", "report"]) assert.equal(makeDoc({ name: "Radium", c: RADIUM, me: { ...me }, contractor: { name: me.from }, doc, period: periodOf("2026-12-01", "2026-12-31"), list: [], now: new Date("2027-01-04T12:00:00") }).empty, true, doc);
  const v = words(RADIUM, "2026-12-01", "2026-12-31", []);
  assert.deepEqual([v.lines, v.fee.lines.length, v.total[1]], [[], 1, "$37,666.66"]);
  // A per-hour client with no work still has nothing to invoice.
  assert.equal(invoice({ rate: 100 }, "2026-12-01", "2026-12-31", []).empty, true);
});

test("earnings: a fixed-fee client with a fee earned and no work is ready to bill", () => {
  const c = earnings({ entries: [], clients: { Radium: RADIUM }, now: NOW }).clients[0];
  assert.deepEqual([c.status, c.cycle.unbilled.hours, c.cycle.unbilled.amount], ["ready", 0, 15053.76]);
  assert.equal(earnings({ entries: [], clients: { Radium: RADIUM }, now: NOW, hide: true }).clients[0].status, "ready", "hidden amounts: still ready");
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
  assert.equal((await call("PUT", "/v1/clients/Radium", RADIUM)).status, 200);
  return call;
}

test("API: a month's fee is invoiced with no work; days already on an invoice are never billed again; made again, it keeps its number and fee", async () => {
  const call = await emptyBook();
  const dec = { client: "Radium", from: "2026-12-01", to: "2026-12-31" };
  const preview = await call("POST", "/v1/documents", { ...dec, preview: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.deepEqual([preview.body.subtotal, preview.body.total], [33333.33, 37666.66]);
  const files = await call("POST", "/v1/documents", { ...dec, preview: "files" });
  assert.deepEqual([files.status, files.body.files.map((f) => f.name.split("-")[0])], [200, ["invoice"]], "only the invoice: no work for a timesheet or report");
  assert.ok(pdfText(Buffer.from(files.body.files[0].data, "base64")).includes("Total due (CAD) $37,666.66"));
  const made = await call("POST", "/v1/documents", dec);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual([made.body.document.subtotal, made.body.document.total, made.body.document.entries], [33333.33, 37666.66, []]);
  assert.match(made.body.document.number, /^\d{4}-\d{4}$/);
  // Days already invoiced: a second invoice over them bills nothing, so there is nothing to make.
  const again = await call("POST", "/v1/documents", { client: "Radium", from: "2026-12-15", to: "2026-12-31" });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  const overlap = await call("POST", "/v1/documents", { client: "Radium", from: "2026-12-16", to: "2027-01-31", preview: true });
  assert.equal(overlap.body.subtotal, 33333.33, "only January");
  const jan = pdfText(Buffer.from((await call("POST", "/v1/documents", { client: "Radium", from: "2026-12-16", to: "2027-01-31", make: ["invoice"], preview: "files" })).body.files[0].data, "base64"));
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
  await store.put(`acct#${sha("maya@example.com")}`, { email: "maya@example.com", devices: {}, ledger: {}, config: { clients: { Radium: { opened: "2026-12-02T15:00:00Z", ...RADIUM, cycle: "month" } }, profile: { from: "Maya Lindqvist", tz: "America/Toronto" }, adjustments: {}, manual: {}, assignments: {}, updated: "2026-12-01T00:00:00Z" },
    documents: [{ id: "d1", made: "2026-12-16T12:00:00Z", client: "Radium", from: "2026-12-01", to: "2026-12-15", number: "2026-0001", entries: [], subtotal: 16129.03, total: 18225.80, currency: "CAD" }] });
  clock.now = Date.parse("2027-01-01T13:00:00Z");
  await rec.deliver("maya@example.com");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].subject, "Radium · December · $19,440.86", "Dec 16 to 31: 16/31 = 17,204.30, HST 2,236.56");
  assert.deepEqual(mails[0].attachments.map((a) => a.name.split("-")[0]), ["invoice"]);
  const a = await store.get(`acct#${sha("maya@example.com")}`);
  assert.deepEqual(a.documents.at(-1).subtotal, 17204.3);
  // Run again: nothing more.
  await rec.deliver("maya@example.com");
  assert.equal(mails.length, 1);
});
