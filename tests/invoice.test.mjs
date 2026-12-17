// The invoice as the owner wants it: standard and dry, every value once, laid out like the invoice
// they send today (INVOICE and its facts, From and Bill to, a green header row, the totals at the
// right, one discreet footer line). The work is summarised (one line for the period's hours; a
// fixed fee's lines only): the timesheet has the details. Read back with pdftotext, in English,
// French and Spanish, per hour and with a fixed fee. Fixed clocks only.
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildInvoice, invoicePdf, invoiceText } from "../lib/documents.mjs";
import { makeDoc } from "../lib/paperwork.mjs";
import { periodOf } from "../lib/api.mjs";
import { formats, t } from "../lib/i18n.mjs";

const dir = mkdtempSync(join(tmpdir(), "ws-invoice-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const flat = (s) => s.replace(/[\s  ]+/g, " ");
const raw = (buf) => { const f = join(dir, `${Math.random()}.pdf`); writeFileSync(f, buf); return execFileSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" }); };
const pdfText = (buf) => flat(raw(buf));

const NOW = new Date("2027-01-04T12:00:00");
const entry = (n, date, hours, description, extra = {}) => ({
  key: `s${n}|${date}`, kind: "recorded", date, start: `${date}T14:00:00.000Z`, end: `${date}T16:00:00.000Z`, session: `s${n}`, short: `s_00000${n}`, agent: "claude-code",
  recorded: hours, hours, description, billable: true, edited: [], files: 3, head: "a".repeat(64), ...extra,
});
const manual = (date, hours, description) => ({ key: `m_${date}`, kind: "manual", date, start: `${date}T00:00:00`, recorded: null, hours, description, billable: true, edited: [] });
const work = [
  entry(1, "2026-12-08", 3.5, "Checkout: retries no longer charge twice"),
  entry(2, "2026-12-09", 2, "Moved invoices to the new billing API"),
  entry(3, "2026-12-09", 1.25, "Fixed the CSV export's dates"),
  manual("2026-12-14", 2.05, "Planning call with the team"),
];
const EMAIL = "owner@example.com";
const me = { from: "Sample Consulting", email: EMAIL, phone: "+1 613 555 0100", address: "3 Example Dr, Ottawa, ON K1A 0A1", currency: "CAD", dueDays: 30,
  taxIds: [{ name: "GST/HST", number: "123456789 RT0001" }], taxes: [{ name: "HST", rate: 13, number: "123456789 RT0001" }], notes: "Wire: Bank 001, transit 12345." };
const hourly = { rate: 175, email: "ap@client.example", address: "100 Sample Ave, Springfield, IL 62701, United States", contact: "Pat Example" };
const FIXED = { feePerYear: 120000, address: "1 Main St\nOttawa ON K1P 1A1" };
const invoice = ({ c = hourly, from = "2026-12-01", to = "2026-12-31", list = work, settings = me, contractor = { name: settings.from }, proof = true } = {}) =>
  makeDoc({ name: "Client Co", c, me: { ...settings }, contractor, doc: "invoice", period: periodOf(from, to), list, number: "2027-0007", now: NOW, proof });
const pdfOf = (out) => out.files.find(([n]) => n.endsWith(".pdf"))[1];

test("like the owner's invoice: INVOICE, its facts, From and Bill to, one line for the period's work, the totals at the right", () => {
  const out = invoice();
  const text = pdfText(pdfOf(out));
  for (const w of ["INVOICE", "INVOICE NO. 2027-0007", "DATE January 4, 2027", "DUE DATE February 3, 2027", "SERVICE PERIOD December 1, 2026 to December 31, 2026", "TERMS Net 30",
    "FROM", "Sample Consulting", "BILL TO", "Client Co", "Attn: Pat Example", "GST/HST: 123456789 RT0001",
    "DESCRIPTION HOURS RATE (CAD) AMOUNT (CAD)", "Professional services 8.80 $175.00 $1,540.00",
    "Subtotal $1,540.00", "HST (13%) $200.20", "Total due (CAD) $1,740.20", "Digitally signed and timestamped · Verify at workstub.dev/verify · Backed by 3 recorded sessions · record"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  assert.ok(!/\bHours \d/.test(text) && !text.includes("Professional services December"), "one line already says its hours and the facts the period: neither is repeated");
  // The service period once, in the facts; not again under the line.
  assert.equal(text.split("December 1, 2026 to December 31, 2026").length - 1, 1, text);
  // The details are the timesheet's: no task, date or DATE column on the invoice.
  for (const w of ["Checkout: retries", "Planning call", "Dec 8, 2026", "DATE DESCRIPTION"]) assert.ok(!text.includes(w), `no "${w}"\n${text}`);
  // What it bills is unchanged: every entry, in the invoice's record (lines), for the proof and duplicates.
  assert.deepEqual(out.invoice.lines.map((l) => l.hours), [3.5, 2, 1.25, 2.05]);
});

test("the line's description: the client's invoice description, for either billing; else Professional services in the invoice's language", () => {
  const line = (o) => pdfText(pdfOf(invoice(o)));
  assert.ok(line({ c: { ...hourly, invoiceDescription: "Backend engineering" } }).includes("Backend engineering 8.80 $175.00 $1,540.00"));
  assert.ok(line({ c: { ...hourly, feeDescription: "Stored before the rename" } }).includes("Stored before the rename 8.80"), "the old field still reads");
  assert.ok(line({ c: { ...FIXED, invoiceDescription: "Retainer" }, list: [] }).includes("Retainer 31/31 $10,000.00 $10,000.00"));
  assert.ok(line({ c: { ...FIXED }, list: [] }).includes("Professional services 31/31"));
  assert.ok(line({ c: { ...hourly, locale: "fr-CA" } }).includes("Services professionnels 8,80"));
  assert.ok(line({ c: { ...hourly, locale: "es-ES" } }).includes("Servicios profesionales 8,80"));
});

test("the currency in the money columns' headings, in the invoice's language", () => {
  const head = (c, extra = {}) => pdfText(pdfOf(invoice({ c, ...extra })));
  const usd = { ...hourly, currency: "USD" };
  for (const [locale, want] of [["en-CA", "DESCRIPTION HOURS RATE (USD) AMOUNT (USD)"], ["fr-CA", "DESCRIPTION HEURES TAUX (USD) MONTANT (USD)"], ["es-ES", "DESCRIPCIÓN HORAS TARIFA (USD) IMPORTE (USD)"]]) {
    const text = head({ ...usd, locale });
    assert.ok(text.includes(want), `${locale}: missing "${want}"\n${text}`);
  }
  for (const [locale, want] of [["en-CA", "SHARE MONTHLY FEE (CAD) AMOUNT (CAD)"], ["fr-CA", "PART HONORAIRES MENSUELS (CAD) MONTANT (CAD)"], ["es-ES", "PROPORCIÓN CUOTA MENSUAL (CAD) IMPORTE (CAD)"]]) {
    const text = head({ ...FIXED, locale }, { list: [] });
    assert.ok(text.includes(want), `${locale}: missing "${want}"\n${text}`);
  }
  assert.ok(head({ ...hourly, rate: undefined }).includes("DESCRIPTION HOURS"), "no rate: no money columns");
});

test("a fixed fee's invoice: its fee lines only; no Work section, tasks or Hours row", () => {
  const out = invoice({ c: FIXED, from: "2026-11-16", to: "2026-12-31" });
  const text = pdfText(pdfOf(out));
  for (const w of ["DESCRIPTION SHARE MONTHLY FEE (CAD) AMOUNT (CAD)", "15/30", "31/31", "Subtotal $15,000.00", "Total due (CAD) $16,950.00"]) assert.ok(text.includes(w), `missing "${w}"\n${text}`);
  for (const w of ["WORK", "Hours", "HOURS", "Checkout: retries", "8.80"]) assert.ok(!text.includes(w), `no "${w}"\n${text}`);
  assert.equal(out.invoice.lines.length, 4, "the work it covers stays in its record");
});

test("the timesheet's total is the invoice's subtotal", async () => {
  const { unzipText } = await import("./unzip.mjs");
  const sheet = (o) => unzipText(makeDoc({ name: "Client Co", c: o.c, me: { ...me }, contractor: { name: me.from }, doc: "timesheet", period: periodOf(o.from, o.to), list: work, now: NOW }).files[0][1], "xl/worksheets/sheet1.xml");
  const totalOf = (xml) => +[...xml.matchAll(/<c r="[A-Z]+\d+"[^>]*>(?:<f>[^<]*<\/f>)?<v>([\d.]+)<\/v><\/c>(?=<\/row>)/g)].at(-1)[1];
  assert.equal(totalOf(sheet({ c: hourly, from: "2026-12-01", to: "2026-12-31" })), invoice().invoice.subtotal);
  assert.equal(totalOf(sheet({ c: FIXED, from: "2026-12-01", to: "2026-12-31" })), invoice({ c: FIXED }).invoice.subtotal, "a fixed fee: the fee under the total");
});

test("dry: no 'added by hand', no summary line, no amount due up top, the due date and the currency once, no session ids", () => {
  for (const [locale, gone] of [["en-CA", ["added by hand", "hours at", "an hour", "AMOUNT DUE", "CAD ·", "Due February", "s_00000"]],
    ["fr-CA", ["ajouté à la main", "l’heure", "MONTANT DÛ", "CAD ·", "Échéance le", "s_00000"]],
    ["es-ES", ["añadido a mano", "la hora", "IMPORTE A PAGAR", "CAD ·", "Vence el", "s_00000"]]]) {
    const text = pdfText(pdfOf(invoice({ c: { ...hourly, locale } })));
    for (const w of gone) assert.ok(!text.includes(w), `${locale}: "${w}" is gone\n${text}`);
  }
});

test("addresses in the country's order: Canada's \"City ON K1A 0A1\", the US's \"City, ST 12345\"; the country when it isn't the other party's", () => {
  const lines = raw(pdfOf(invoice())).split("\n");
  const has = (re) => assert.ok(lines.some((l) => re.test(l)), `${re}\n${lines.join("\n")}`);
  // Typed on one line before the fields: read into them and printed like them.
  has(/^\s*3 Example Dr\s/); has(/^\s*Ottawa ON K1A 0A1\s/); has(/^\s*Canada\s/);
  has(/\s100 Sample Ave\s*$/); has(/\sSpringfield, IL 62701\s*$/); has(/\sUnited States\s*$/);
  assert.ok(!lines.some((l) => /Ottawa, ON/.test(l)));
  // The same country: no country line on either side; a unit number before the street.
  const home = raw(pdfOf(invoice({ c: { ...hourly, address: { street: "1 Main St", unit: "4", city: "Gatineau", region: "QC", postal: "J8X 1A1", country: "CA" } } })));
  assert.ok(home.includes("4-1 Main St") && home.includes("Gatineau QC J8X 1A1") && !home.includes("Canada"), home);
  // In French: the country's name too.
  assert.ok(raw(pdfOf(invoice({ c: { ...hourly, locale: "fr-CA" } }))).includes("États-Unis"));
});

test("Bill to: the client's legal name when it has one, else its name; the name stays the file's", () => {
  const out = invoice({ c: { ...hourly, legalName: "Client Company Holdings Inc." } });
  const text = pdfText(pdfOf(out));
  assert.ok(text.includes("BILL TO") && text.includes("Client Company Holdings Inc."), text);
  assert.ok(!/\bClient Co\b(?! ?mpany)/.test(text.replace("Client Company Holdings Inc.", "")), "the short name isn't printed beside it");
  assert.ok(pdfText(pdfOf(invoice())).includes("Client Co"), "no legal name: the name");
  assert.equal(out.files[0][0], "invoice-2027-0007.pdf");
});

test("an address kept as typed (it didn't parse cleanly) prints as typed", () => {
  const text = raw(pdfOf(invoice({ c: { ...hourly, address: "Alderbrook Market Ltd.\n400 King Street West\nToronto ON M5V 1K4" } })));
  for (const l of ["Alderbrook Market Ltd.", "400 King Street West", "Toronto ON M5V 1K4"]) assert.ok(text.includes(l), text);
});

// The double email: an invoice's email can come from your business email (settings), the
// account's email (scheduled delivery, server/records.mjs: contractorOf, when the business email is
// blank), the name itself (the delivery's name falls back to the account email) and your payment
// notes. Whichever way, it's printed once.
test("your email once, wherever it comes from", () => {
  const count = (text, s) => text.split(s).length - 1;
  const cases = {
    "business email": invoice(),
    "account email, the same as the business email": invoice({ contractor: { name: me.from, email: EMAIL } }),
    "no business name: the account email as the name": { files: [["x.pdf", invoicePdf(buildInvoice({ client: "Client Co", c: hourly, period: periodOf("2026-12-01", "2026-12-31"), list: work, contractor: { name: EMAIL, email: EMAIL }, number: "1", issued: NOW, currency: "CAD", dueDays: 30 }))]] },
    "no name at all": { files: [["x.pdf", invoicePdf(buildInvoice({ client: "Client Co", c: hourly, period: periodOf("2026-12-01", "2026-12-31"), list: work, contractor: { email: EMAIL }, number: "1", issued: NOW, currency: "CAD", dueDays: 30 }))]] },
    "your notes give it for payment": invoice({ settings: { ...me, notes: `Interac e-Transfer to ${EMAIL}` } }),
    "your address repeats it": invoice({ settings: { ...me, address: `3 Example Dr\nOttawa, ON K1A 0A1\n${EMAIL}` } }),
  };
  for (const [why, out] of Object.entries(cases)) assert.equal(count(pdfText(pdfOf(out)), EMAIL), 1, why);
  // The phone and a registration typed in the address too: once.
  const text = pdfText(pdfOf(invoice({ settings: { ...me, address: `3 Example Dr\n+1 613 555 0100\nGST/HST: 123456789 RT0001` } })));
  assert.equal(count(text, "+1 613 555 0100"), 1);
  assert.equal(count(text, "123456789 RT0001"), 1, "the HST number is with your registrations, not again on the tax's row");
});

// The rule: no value worth reading appears twice. Allowed pairs, each one deliberate:
const ALLOWED = {
  oneLine: "an invoice with one money line: that line's amount is the subtotal (the total without taxes)",
  monthlyColumn: "the month's fee on each fee line: a column, like the rate on each line of work",
  wholeMonth: "a fee line for a whole month: its amount is the month's fee (Share 31/31)",
  oneWorkLine: "one line of work (one rate): its hours are the Hours row",
  periodUnderLine: "the service period under the line's description, as the owner asked, and in the facts",
  laterPages: "each later page's head: your name and the invoice number",
};
function values(inv, settings, contractorEmail, pages) {
  const f = formats(inv.locale), money = (n) => f.money(n, inv.currency);
  const v = invoiceText(inv);
  const out = new Map(); // value -> times it may appear
  const add = (s, times = 1) => { if (s) out.set(flat(s), Math.max(out.get(flat(s)) || 0, times)); };
  for (const s of [settings.email, contractorEmail, inv.to.email, settings.phone, inv.from.name, ...(settings.taxIds || []).map((x) => x.number)]) add(s);
  for (const s of [...v.from.lines, ...v.to.lines]) add(s);
  add(inv.to.name); // in Bill to only
  add(inv.from.name, pages); add(inv.number, pages); // ALLOWED.laterPages
  for (const s of [f.long(inv.issued), f.long(inv.due), ...v.facts.map(([, x]) => x)]) add(s);
  for (const l of v.lines) add(l.dates, 2); // ALLOWED.periodUnderLine
  // Money and hours: each place the invoice shows a figure on purpose counts once, so the same
  // figure in two of them is one of the ALLOWED pairs; anywhere else, it's a repeat.
  const places = new Map(), place = (s) => places.set(flat(s), (places.get(flat(s)) || 0) + 1);
  for (const l of inv.fee || []) { place(money(l.monthly)); place(money(l.amount)); } // ALLOWED.monthlyColumn, ALLOWED.wholeMonth
  for (const l of v.lines) if (l.amount) place(l.amount);
  if (inv.total != null) { if (inv.taxes.length) place(money(inv.subtotal)); for (const x of inv.taxes) place(money(x.amount)); place(money(inv.total)); } // ALLOWED.oneLine
  for (const [, x] of v.totals.filter(([k]) => k === t(inv.locale, "hours"))) place(x);
  for (const l of v.lines) place(l.hours); // ALLOWED.oneWorkLine
  for (const [s, n] of places) out.set(s, Math.max(out.get(s) || 0, n));
  return out;
}
const times = (text, s) => (text.match(new RegExp(`(?<![\\w@.,/-])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w@]|[.,]\\d)`, "g")) || []).length;

test("the rule: no value appears twice, apart from the pairs allowed (listed in ALLOWED)", () => {
  assert.deepEqual(Object.keys(ALLOWED), ["oneLine", "monthlyColumn", "wholeMonth", "oneWorkLine", "periodUnderLine", "laterPages"]);
  const one = [entry(1, "2026-12-08", 3.5, "Checkout")];
  const variants = {
    "hourly": { },
    "hourly, French": { c: { ...hourly, locale: "fr-CA" } },
    "hourly, Spanish, no taxes": { c: { ...hourly, locale: "es-ES", taxes: [] } },
    "hourly, one line, no taxes": { list: one, c: { ...hourly, taxes: [] } },
    "hourly, account email equal to the business email": { contractor: { name: me.from, email: EMAIL } },
    "hourly, no business email: the account's": { settings: { ...me, email: undefined }, contractor: { name: me.from, email: EMAIL } },
    "hourly, payment by email": { settings: { ...me, notes: `Interac e-Transfer to ${EMAIL}` } },
    "fixed fee, two months, with work": { c: FIXED, from: "2026-11-16", to: "2026-12-31" },
    "fixed fee, one month, no work, French": { c: { ...FIXED, locale: "fr-CA" }, list: [] },
    "fixed fee, one month, one task, no taxes": { c: { ...FIXED, taxes: [] }, list: one },
  };
  for (const [name, o] of Object.entries(variants)) {
    const out = invoice(o);
    const pages = raw(pdfOf(out)).split("\f").length - 1;
    const text = pdfText(pdfOf(out));
    for (const [value, max] of values(out.invoice, o.settings || me, o.contractor?.email, pages)) {
      const n = times(text, value);
      assert.ok(n >= 1 && n <= max, `${name}: "${value}" appears ${n} times (at most ${max})\n${text}`);
    }
  }
});

test("free previews: marked PREVIEW, with no footer line", () => {
  const text = pdfText(pdfOf(makeDoc({ name: "Client Co", c: hourly, me: { ...me }, contractor: { name: me.from }, doc: "invoice", period: periodOf("2026-12-01", "2026-12-31"), list: work, now: NOW, preview: true })));
  assert.match(text, /Preview — not a valid invoice/);
  assert.ok(!text.includes("workstub.dev/verify") && !text.includes("Backed by"), text);
});

// How to pay (lib/payment.mjs): the client's chosen payment methods under the totals, in full, in
// the invoice's language; given apart from the invoice's data, which never holds them.
const PAYING = [
  { id: "pm_1", type: "etransfer", country: "CA", email: "pay@sample.example" },
  { id: "pm_2", type: "eft", country: "CA", institution: "999", transit: "12345", account: "1234567053", holder: "Sample Consulting Inc." },
  { id: "pm_3", type: "link", country: "CA", url: "https://buy.stripe.com/test_7sample" },
];
const paid = (o = {}, payment = PAYING) => makeDoc({ name: "Client Co", c: hourly, me: { ...me, notes: undefined }, contractor: { name: me.from }, doc: "invoice", period: periodOf("2026-12-01", "2026-12-31"), list: work, number: "2027-0007", now: NOW, proof: true, payment, ...o });

test("how to pay: PAYMENT under the totals, each chosen method on short lines with its full values, a link clickable; nothing in the invoice's data", () => {
  const out = paid();
  const text = pdfText(pdfOf(out));
  assert.ok(text.includes("Total due (CAD) $1,740.20 PAYMENT Interac e-Transfer: pay@sample.example Direct deposit (EFT) Institution 999 · Transit 12345 · Account 1234567053 Account holder: Sample Consulting Inc. Pay online: https://buy.stripe.com/test_7sample"), text);
  assert.match(Buffer.from(pdfOf(out)).toString("latin1"), /\/URI \(https:\/\/buy\.stripe\.com\/test_7sample\)/);
  const json = out.files.find(([n]) => n.endsWith(".json"))[1].toString();
  for (const v of ["1234567053", "pay@sample.example", "Sample Consulting Inc."]) assert.ok(!json.includes(v) && !JSON.stringify(out.invoice).includes(v), v);
  // In French and Spanish.
  const fr = pdfText(pdfOf(paid({ c: { ...hourly, locale: "fr-CA" } })));
  assert.ok(fr.includes("PAIEMENT Virement Interac : pay@sample.example Dépôt direct (TEF) Institution 999 · Transit 12345 · Compte 1234567053 Titulaire du compte : Sample Consulting Inc. Payer en ligne : https://buy.stripe.com/test_7sample"), fr);
  const es = pdfText(pdfOf(paid({ c: { ...hourly, locale: "es-ES" } })));
  assert.ok(es.includes("PAGO Transferencia Interac: pay@sample.example Depósito directo (EFT) Institución 999 · Tránsito 12345 · Cuenta 1234567053 Titular de la cuenta: Sample Consulting Inc. Pagar en línea: https://buy.stripe.com/test_7sample"), es);
});

test("how to pay: none chosen, no PAYMENT block; notes stay as they were, after the methods when there are both", () => {
  assert.ok(!pdfText(pdfOf(paid({}, []))).includes("PAYMENT"));
  assert.ok(pdfText(pdfOf(invoice())).includes("PAYMENT Wire: Bank 001, transit 12345."), "notes alone, as before");
  const both = pdfText(pdfOf(paid({ me: me }, PAYING.slice(0, 1))));
  assert.ok(both.includes("PAYMENT Interac e-Transfer: pay@sample.example Wire: Bank 001, transit 12345."), both);
  assert.equal(both.split("PAYMENT").length - 1, 1, "one heading");
});
