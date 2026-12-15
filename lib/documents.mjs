// The two documents, laid out like the website: typeset stationery, Workstub's green (#20583d)
// for the few things that should stand out.
//   timesheetXlsx: every entry (a session on a day): times, where it comes from (recorded, with
//                  its session and files changed, or added by hand), recorded and billable hours,
//                  amounts, totals as formulas. timesheetPreviewPdf: its free preview.
//   invoicePdf:    the bill: a standard invoice
// Every document is made from entries alone (lib/deliver.mjs: dayEntries), so the same code runs
// on the contractor's computer and on the server.
import { rootOf } from "./sessions.mjs";
import { daysOf, firstLine, lineAmount, localDate, sessionsOf, totals, workText } from "./deliver.mjs";
import { xlsx } from "./xlsx.mjs";
import { totals as bookTotals, descriptionOf, feeLines, feeOf, rateOf, sumFee } from "./book.mjs";
import { pdf } from "./pdf.mjs";
import { formats, t } from "./i18n.mjs";
import { addressLines, countryOf } from "./address.mjs";
import { paymentLines } from "./payment.mjs";
import { excelDate, excelTime } from "./xlsx.mjs";

const INK = [0.086, 0.086, 0.086], GREY = [0.416, 0.416, 0.392], HAIR = [0.866, 0.862, 0.835];
const GREEN = [32 / 255, 88 / 255, 61 / 255];
const M = 54; // margin
export const VERIFY_URL = "https://workstub.dev/verify";
// What a session did: its description. A session nobody described yet is "Development work", in
// the document's language, never the counts dayEntries keeps ("12 tool calls across 3 files").
const WORK = /^(\d+) tool calls? across (\d+) files?$/;
const workIn = (locale, e) => {
  const text = workText(e);
  return !text || WORK.test(text) ? t(locale, "devWork") : text;
};

// --- Invoice data --------------------------------------------------------------------------

// The record keeps one line per entry (a piece of work on a day) with billable time: what the
// invoice bills, for its proof and so no entry is billed twice. The invoice prints them summed
// (invoiceText); the timesheet has the details. Entries that aren't billable are left off the bill
// but stay in the timesheet. Taxes apply to the subtotal. A fixed-fee client (lib/book.mjs:
// feeLines): the fee's lines (one per month: its days, share and amount) carry the money; the
// work's lines carry hours only (rate and amount null). Every money line is named by the client's
// invoice description, else "Professional services". A fee line's unpaid time (unpaid) is taken
// off the subtotal; taxes apply to what is left.
// fee: the fee's lines to bill (lib/book.mjs: openFeeLines); by default every day of the period's.
export function buildInvoice({ client, c, period, list, contractor, number, issued, currency, dueDays, taxes = [], notes, locale = "en-CA", fee: feeDue }) {
  const f = formats(locale), rate = rateOf(c);
  const lines = list.filter((e) => e.billable > 0).map((e) => (
    { date: e.date, session: e.short, hours: e.billable, rate, amount: rate ? lineAmount(e.billable, rate) : null, text: workIn(locale, e) || t(locale, "work"), detail: (e.summary || "").split("\n").slice(1).join(" ").trim() || undefined, ...(e.kind === "manual" ? { manual: true } : {}) }));
  const sessions = sessionsOf(list.filter((e) => e.kind !== "manual"));
  const iso = (d) => localDate(d);
  const { first, last } = daysOf(period);
  const text = descriptionOf(c) || t(locale, "services");
  const fee = (feeDue ?? feeLines(c, first, last)).map((l) => ({ text, ...l }));
  const sums = bookTotals(lines, rate, taxes, c.feePerYear != null ? sumFee(fee) : null);
  return {
    v: 1, number, issued: iso(issued), due: iso(new Date(issued.getTime() + dueDays * 864e5)), dueDays, currency,
    from: Object.fromEntries(Object.entries(contractor).filter(([, v]) => v != null && v !== "")), to: Object.fromEntries(Object.entries({ name: c.legalName || client, contact: c.contact, address: c.address, email: c.email, taxId: c.taxId }).filter(([, v]) => v)),
    locale, period: t(locale, "workFrom", { from: f.long(first), to: f.long(last) }), first, last,
    ...(c.feePerYear != null ? { fee } : { text }), lines, rate, subtotal: sums.subtotal, taxes: sums.taxes, total: sums.total, ...(notes ? { notes } : {}),
    sessions: sessions.map((s) => [s.id, s.chain.head]), root: rootOf(sessions),
  };
}

// --- Timesheet -----------------------------------------------------------------------------

// A green band (the title, who it's from), the client, period and currency, then one row per
// entry under a green header row that stays in view, every other row lightly striped, then the
// totals as formulas (with their values, for apps that don't compute). Dates and times are real
// ones; hours read 0.00 and money #,##0.00 in its currency. Each row's amount is the invoice
// line's (rounded once), so the total is the invoice's subtotal. It prints landscape, one page
// wide, the header row on every page. A second sheet says how to verify it: the record and each
// session's record head (the link only when the file carries a proof).
// A fixed-fee client's has no rate or amount columns: its fee (lib/book.mjs: feeOf), under the
// invoice's description, is under the total.
export function timesheetXlsx({ client, c, period, list, comment, verify: verifiable = !!comment, locale = "en-CA", contractor = {}, currency = c.currency || "CAD" }) {
  const rate = rateOf(c), f = formats(locale), m = (k) => t(locale, k);
  const { first, last } = daysOf(period);
  // The fee before its unpaid time, then the unpaid time taken off it (lib/book.mjs: feeLines).
  const fee = feeOf(c, first, last), lines = fee != null ? feeLines(c, first, last) : [];
  const unpaid = Math.round(lines.reduce((a, l) => a + (l.unpaid || []).reduce((s, u) => s + u.amount, 0), 0) * 100) / 100;
  const feeRow = (label, v) => [{ v: label, style: "totalLabel" }, ...[1, 2, 3, 4, 5, 6, 7].map(() => ({ v: "", style: "totalBlank" })), { v: Math.round(v * 100) / 100, style: "totalMoney" }];
  const h2 = (ms) => Math.round((ms / 3_600_000) * 100) / 100;
  const hm = (iso) => f.time(iso).replace(/\D+/g, ":").replace(/^:|:$/g, "");
  const HEAD = 6; // the header row; entries start under it
  const width = rate ? 11 : 9, lastCol = rate ? "K" : "I";
  const header = [m("date"), m("start"), m("end"), m("session"), m("source"), m("description"), m("files"), m("recordedH"), m("billableH"), ...(rate ? [m("rate"), m("amount")] : [])]
    .map((v, i) => ({ v, style: i >= 6 ? "brandRight" : "brand" }));
  const rows = list.map((e, i) => {
    const manual = e.kind === "manual", st = (name) => (i % 2 ? `${name}Stripe` : name);
    const blank = { v: "", style: st("cell") };
    return [{ v: excelDate(e.date), style: st("date") }, manual ? blank : { v: excelTime(hm(e.start)), style: st("time") }, manual ? blank : { v: excelTime(hm(e.end)), style: st("time") },
      manual ? blank : { v: e.short, style: st("muted") }, { v: m(manual ? "addedByHand" : "recorded"), style: st("muted") }, { v: workIn(locale, e), style: st("wrap") },
      manual || !e.files ? blank : { v: e.files, style: st("cell") }, manual ? blank : { v: h2(e.recorded), style: st("num") }, { v: e.billable, style: st("num") },
      ...(rate ? [{ v: rate, style: st("cash") }, { v: lineAmount(e.billable, rate), style: st("cash") }] : [])];
  });
  const from = HEAD + 1, to = HEAD + Math.max(1, list.length);
  const sum = totals(list, rate);
  const recordedTotal = Math.round(list.reduce((a, e) => a + h2(e.recorded) * 100, 0)) / 100;
  const total = [{ v: m("total"), style: "totalLabel" }, ...[1, 2, 3, 4, 5, 6].map(() => ({ v: "", style: "totalBlank" })),
    { f: `SUM(H${from}:H${to})`, v: recordedTotal, style: "totalHours" }, { f: `SUM(I${from}:I${to})`, v: sum.billable, style: "totalHours" },
    ...(rate ? [{ v: "", style: "totalBlank" }, { f: `SUM(K${from}:K${to})`, v: sum.amount, style: "totalMoney" }] : [])];
  const band = Array.from({ length: width }, (_, i) => ({ v: i === 0 ? m("timesheet") : i === width - 1 ? contractor.name || "" : "", style: i === width - 1 ? "bandRight" : "band" }));
  const top = [
    band,
    [{ v: m("client"), style: "label" }, { v: client, style: "bold" }],
    [{ v: m("period"), style: "label" }, t(locale, "range", { from: f.short(first), to: f.short(last) })],
    [{ v: rate || fee != null ? m("currency") : "", style: "label" }, rate || fee != null ? currency : ""],
    [],
  ];
  // The verification sheet: where to check the file, the record, and each session's record head.
  const sessions = [...new Map(list.filter((e) => e.kind !== "manual").map((e) => [e.session, { short: e.short, head: e.head }])).values()];
  const verify = [
    [{ v: m("verification"), style: "band" }, { v: "", style: "band" }],
    [],
    ...(verifiable ? [[{ v: m("verifyAt"), style: "label" }, { f: `HYPERLINK("${VERIFY_URL}","${VERIFY_URL.replace("https://", "")}")`, v: VERIFY_URL.replace("https://", ""), style: "link" }]] : []),
    [{ v: m("record"), style: "label" }, { v: rootOf(sessionsOf(list)), style: "mono" }],
    [],
    [{ v: m("session"), style: "brand" }, { v: m("recordHead"), style: "brand" }],
    ...sessions.map((s, i) => [{ v: s.short, style: i % 2 ? "mutedStripe" : "muted" }, { v: s.head, style: i % 2 ? "monoStripe" : "mono" }]),
  ];
  return xlsx([
    { name: m("timesheet"), rows: [...top, header, ...rows, total, ...(fee != null ? [feeRow(descriptionOf(c) || m("services"), fee + unpaid), ...(unpaid ? [feeRow(m("unpaidTime"), -unpaid)] : [])] : [])], widths: [12, 8, 8, 11, 17, 52, 10, 16, 16, ...(rate ? [12, 14] : [])], header: false, freeze: HEAD, autoFilter: `A${HEAD}:${lastCol}${to}`,
      heights: { 1: 30, [HEAD]: 20 }, merge: [`A1:${String.fromCharCode(64 + Math.ceil(width / 2))}1`], print: { landscape: true, footer: `${m("timesheet")} · ${client}` }, printTitles: HEAD },
    { name: m("verification"), rows: verify, widths: [20, 72], header: false, heights: { 1: 30 }, print: { footer: `${m("timesheet")} · ${client}` } },
  ], { currency, proof: comment });
}

// --- PDF pieces ----------------------------------------------------------------------------

function caps(doc, x, y, text, opts = {}) {
  doc.text(x, y, text.toUpperCase(), { font: "sans-bold", size: 7, color: GREY, ...opts });
}

// A preview (free accounts): "PREVIEW" across every page and one line at its foot, so it can't
// pass for the real document. It carries no proof (an invoice shows the number it would get).
function watermark(doc, what) {
  doc.eachPage(() => {
    doc.group({ rotate: 45, origin: [doc.W / 2, doc.H / 2], opacity: 0.13 }, () => doc.text(doc.W / 2, doc.H / 2 + 40, "PREVIEW", { font: "sans-bold", size: 130, color: [0.8, 0.1, 0.1], align: "center" }));
    doc.rect(0, doc.H - 22, doc.W, 22, { fill: [1, 0.93, 0.85] });
    doc.text(doc.W / 2, doc.H - 8, `Preview — not a valid ${what}. Upgrade to Workstub Professional to issue it.`, { font: "sans-bold", size: 8.5, color: [0.6, 0.1, 0.1], align: "center" });
  });
}

// --- Timesheet preview PDF -----------------------------------------------------------------

// A free account's look at its timesheet (an .xlsx can't carry a watermark): the title, client and
// period, then each line's date, work, source and billable hours (and amount, with a rate) under a
// green header, and the totals; marked PREVIEW, with no proof.
export function timesheetPreviewPdf({ client, c, period, list, locale = "en-CA", contractor = {}, currency = c.currency || "CAD" }) {
  const f = formats(locale), m = (k, v) => t(locale, k, v), rate = rateOf(c);
  const money = (n) => f.money(n, currency);
  const { first, last } = daysOf(period);
  const doc = pdf({ size: "letter" });
  doc.meta({ title: `${m("timesheet")}: ${client}`, author: contractor.name || "", subject: m("span", { from: f.long(first), to: f.long(last) }) });
  const R = doc.W - M, BOTTOM = doc.H - 60;
  const cols = { date: M + 8, text: M + 78, source: rate ? R - 175 : R - 95, hours: rate ? R - 80 : R - 8, amount: R - 8 };
  const textW = cols.source - 12 - cols.text;
  const head = (y) => {
    doc.rect(M, y, R - M, 22, { fill: GREEN });
    for (const [x, label, align] of [[cols.date, m("date")], [cols.text, m("description")], [cols.source, m("source")], [cols.hours, m("hours"), "right"], ...(rate ? [[cols.amount, m("amount"), "right"]] : [])]) caps(doc, x, y + 14, label, { color: WHITE, size: 7.5, align });
    return y + 22;
  };
  doc.page();
  doc.text(M, 76, m("timesheet").toUpperCase(), { font: "sans-bold", size: 28, color: INK });
  doc.text(M, 104, client, { font: "sans-bold", size: 11, color: INK });
  doc.text(M, 119, m("span", { from: f.long(first), to: f.long(last) }), { font: "sans", size: 9.5, color: GREY });
  if (contractor.name) doc.text(R, 76, contractor.name, { font: "sans", size: 9.5, color: GREY, align: "right" });
  let y = head(140), shown = null;
  for (const e of list) {
    const lines = doc.wrap(workIn(locale, e), { font: "sans", size: 9.5, width: textW });
    const h = 14 + lines.length * 12 + 1;
    if (y + h > BOTTOM) { doc.page(); y = head(60); shown = null; }
    if (e.date !== shown) doc.text(cols.date, y + 14, f.short(e.date), { font: "sans", size: 9, color: GREY });
    shown = e.date;
    lines.forEach((l, i) => doc.text(cols.text, y + 14 + i * 12, l, { font: "sans", size: 9.5, color: INK }));
    doc.text(cols.source, y + 14, m(e.kind === "manual" ? "addedByHand" : "recorded"), { font: "sans", size: 9, color: GREY });
    doc.text(cols.hours, y + 14, f.h2(e.billable), { font: "sans", size: 9.5, color: INK, align: "right" });
    if (rate) doc.text(cols.amount, y + 14, money(lineAmount(e.billable, rate)), { font: "sans", size: 9.5, color: INK, align: "right" });
    y += h;
    doc.line(M, y, R, y, { width: 0.4, color: HAIR });
  }
  const sum = totals(list, rate);
  if (y + 30 > BOTTOM) { doc.page(); y = 60; }
  y += 20;
  doc.text(cols.text, y, m("total"), { font: "sans-bold", size: 10, color: INK });
  doc.text(cols.hours, y, f.h2(sum.billable), { font: "sans-bold", size: 10, color: INK, align: "right" });
  if (rate) doc.text(cols.amount, y, money(sum.amount), { font: "sans-bold", size: 10, color: INK, align: "right" });
  footnote(doc, { verify: false }, locale);
  watermark(doc, "timesheet");
  return doc.toBuffer();
}

// --- Invoice PDF ---------------------------------------------------------------------------

// The invoice's words and figures, as its PDF writes them, in its language: what invoicePdf lays
// out. Dry: every value once. Your details and the client's are printed once each (an email, a
// phone, an address line or a registration seen before, or an email or phone your payment notes
// already give, is left out), the due date only in the facts, the hours only in the totals.
const once = (notes) => {
  const seen = new Set(), key = (s) => String(s).trim().replace(/\s+/g, " ").toLowerCase();
  const said = notes ? key(notes) : "";
  const inNotes = (k) => said && (k.includes("@") || /^\+?[\d ().-]{7,}$/.test(k)) && said.includes(k);
  return { see: (s) => s && seen.add(key(s)), keep: (lines) => lines.filter(Boolean).filter((l) => { const k = key(l); if (!k || seen.has(k) || inNotes(k)) return false; seen.add(k); return true; }) };
};
// payment: the client's chosen payment methods, values opened (lib/payment.mjs: paymentLines);
// given apart from inv, so the invoice's data never holds them.
export function invoiceText(inv, payment = []) {
  const locale = inv.locale || "en-CA", f = formats(locale), m = (k, v) => t(locale, k, v);
  const money = (n) => f.money(n, inv.currency);
  // A money column's heading names its currency: "Rate (USD)".
  const inCurrency = (k) => m("inCurrency", { label: m(k), currency: inv.currency });
  const withRate = !inv.fee && inv.lines.some((l) => l.amount != null);
  const hours = inv.lines.reduce((a, l) => a + l.hours, 0);
  // Per hour: one line for the period's work per rate (one, unless it changed), its hours and
  // amount the sums of the entries' (so its amount is theirs, rounded once each).
  const byRate = new Map();
  if (!inv.fee) for (const l of inv.lines) {
    const g = byRate.get(l.rate) || byRate.set(l.rate, { hours: 0, amount: 0 }).get(l.rate);
    g.hours += l.hours; g.amount += l.amount ?? 0;
  }
  const period = !inv.first ? inv.period : inv.first === inv.last ? f.long(inv.first) : m("span", { from: f.long(inv.first), to: f.long(inv.last) });
  const from = inv.from || {}, to = inv.to || {};
  // Your name (your email when there is none yet), then your address on its lines, email, phone
  // and each registration; the client's name, then who to address, its address, email and tax id.
  const name = from.name || from.email || "";
  const values = once(inv.notes);
  values.see(name); values.see(to.name);
  // Addresses in their country's order; each one's country when it isn't the other party's.
  const home = countryOf(from.address), away = countryOf(to.address);
  const fromLines = values.keep([...addressLines(from.address, { other: away, locale }), from.email, from.phone, ...(from.taxIds || []).map((x) => m("registration", { name: x.name, number: x.number }))]);
  const toLines = values.keep([to.contact ? m("attn", { name: to.contact }) : null, ...addressLines(to.address, { other: home, locale }), to.email, to.taxId ? m("taxId", { id: to.taxId }) : null]);
  // A tax's number is printed with your registrations; on its row only when it isn't there.
  const registered = new Set((from.taxIds || []).map((x) => x.number));
  return {
    locale, currency: inv.currency, title: m("invoice"),
    facts: [...(inv.number ? [[m("invoiceNo"), inv.number]] : []), [m("date"), f.long(inv.issued)], ...(inv.due !== inv.issued ? [[m("dueDate"), f.long(inv.due)]] : []),
      [m("servicePeriod"), period],
      ...(inv.dueDays != null ? [[m("terms"), inv.dueDays ? m("termsDays", { n: inv.dueDays }) : m("onReceipt")]] : [])],
    from: { label: m("from"), name, lines: fromLines.slice(0, 10) },
    to: { label: m("billedTo"), name: to.name, lines: toLines.slice(0, 10) },
    // A fixed fee: its lines only (description, its days in small print unless they are the service
    // period's, share of the month, the month's fee, amount), each followed by its unpaid time, a
    // line per date ("Unpaid time · Dec 12 · 4.00 h", −$769.23); the work is the timesheet's.
    ...(inv.fee ? { fee: { head: { description: m("description"), share: m("share"), monthly: inCurrency("monthlyFee"), amount: inCurrency("amount") },
      lines: inv.fee.flatMap((l) => [{ text: l.text, dates: l.from === inv.first && l.to === inv.last ? "" : m("span", { from: f.monthDay(l.from), to: f.long(l.to) }), share: `${l.days}/${l.of}`, monthly: money(l.monthly), amount: money(l.amount) },
        ...(l.unpaid || []).map((u) => ({ text: m("unpaidLine", { date: f.dayMonth(u.date), h: f.h2(u.hours) }), dates: "", share: "", monthly: "", amount: `−${money(u.amount)}`, unpaid: true }))]) } } : {}),
    head: { description: m("description"), hours: m("hours"), ...(withRate ? { rate: inCurrency("rate"), amount: inCurrency("amount") } : {}) },
    // The description (the client's, else Professional services); the service period is in the facts.
    lines: [...byRate].map(([rate, g]) => ({ text: inv.text || m("services"), dates: "", hours: f.h2(g.hours),
      ...(withRate ? { rate: rate != null ? money(rate) : "", amount: money(Math.round(g.amount * 100) / 100) } : {}) })),
    // The hours (per hour, unless the total is in hours), the subtotal when taxes follow it, each tax.
    // Hours: only when there are several lines to add up (one line already says them).
    totals: [...(!inv.fee && byRate.size > 1 && inv.total != null ? [[m("hours"), f.h2(hours)]] : []),
      ...(inv.total != null && inv.taxes?.length ? [[m("subtotal"), money(inv.subtotal)], ...inv.taxes.map((x) => [`${x.name} (${f.percent(x.rate)})${x.number && !registered.has(x.number) ? ` · ${x.number}` : ""}`, money(x.amount)])] : [])],
    total: [m("totalDueIn", { currency: inv.currency }), inv.total == null ? `${f.h2(hours)} h` : money(inv.total)],
    // How to pay: PAYMENT, each chosen method on a few short lines (in full), then the notes.
    ...(payment.length || inv.notes ? { notes: { label: m("payment"), methods: payment.map((p) => paymentLines(p, locale)), text: inv.notes || "" } } : {}),
  };
}

// A standard invoice, plain and dry: INVOICE top left, its number, date, due date, service period
// and terms top right; From and Bill to; the period's line (or a fixed fee's lines) under a green
// header row; the hours, subtotal,
// each tax and the total due at the right; how to pay (the client's payment methods, your notes).
// One discreet footer line:
// where to verify it and the record it's made from (signed invoices, and a Professional's exact
// preview of one: verify), and the page when there are several.
const WHITE = [1, 1, 1];
export function invoicePdf(inv, { comment, preview = false, verify = !!comment, payment = [] } = {}) {
  const locale = inv.locale || "en-CA", m = (k, v) => t(locale, k, v);
  const v = invoiceText(inv, payment);
  const doc = pdf({ size: "letter" });
  doc.meta({ title: `${m("invoice")} ${inv.number || ""}`.trim(), author: inv.from?.name || "", subject: m("invoiceFor", { client: inv.to.name }) });
  const R = doc.W - M, withRate = "rate" in v.head;
  // Room for the money headings with their currency ("MONTANT (USD)") in each language.
  const cols = { text: M + 8, hours: withRate ? R - 150 : R - 8, rate: R - 82, amount: R - 8 };
  const textW = cols.hours - (withRate ? 40 : 60) - cols.text;
  const band = (y, cells) => {
    doc.rect(M, y, R - M, 22, { fill: GREEN });
    for (const [x, label, align] of cells) caps(doc, x, y + 14, label, { color: WHITE, size: 7.5, align });
    return y + 22;
  };
  const tableHead = (y) => band(y, [[cols.text, v.head.description], [cols.hours, v.head.hours, "right"], ...(withRate ? [[cols.rate, v.head.rate, "right"], [cols.amount, v.head.amount, "right"]] : [])]);
  // Later pages: a short head (who and which invoice), then the table goes on.
  const continued = () => {
    doc.page();
    doc.text(M, 66, v.from.name, { font: "sans-bold", size: 9, color: INK });
    doc.text(R, 66, `${v.title} ${inv.number || ""}`.trim(), { font: "sans", size: 9, color: GREY, align: "right" });
    doc.line(M, 76, R, 76, { width: 0.8, color: INK });
    return 92;
  };
  // A fixed fee's table: description and its days, share, the month's fee, amount.
  const fc = { share: R - 226, monthly: R - 90, amount: R - 8 }, fw = fc.share - 50 - M;
  const feeHead = (y) => band(y, [[M + 8, v.fee.head.description], [fc.share, v.fee.head.share, "right"], [fc.monthly, v.fee.head.monthly, "right"], [fc.amount, v.fee.head.amount, "right"]]);
  const nextPage = () => (v.fee ? feeHead : tableHead)(continued());
  const BOTTOM = doc.H - 60; // where the footer starts
  doc.page();

  // INVOICE, and its facts: small grey labels, their values beside them.
  doc.text(M, 76, v.title.toUpperCase(), { font: "sans-bold", size: 28, color: INK }); // on the second fact's line
  const KL = R - 290, KV = KL + 100, kw = R - KV;
  let ky = 60;
  for (const [k, x] of v.facts) {
    caps(doc, KL, ky, k);
    const ls = doc.wrap(x, { font: "sans", size: 9, width: kw });
    ls.forEach((l, i) => doc.text(KV, ky + i * 12, l, { font: "sans", size: 9, color: INK }));
    ky += Math.max(1, ls.length) * 12 + 4;
  }

  // From and Bill to, side by side.
  let y = Math.max(ky, 88) + 22;
  const party = (x, p, w) => {
    caps(doc, x, y, p.label);
    let py = y + 17;
    for (const l of doc.wrap(p.name || "", { font: "sans-bold", size: 10.5, width: w })) { doc.text(x, py, l, { font: "sans-bold", size: 10.5, color: INK }); py += 13; }
    py += 1;
    for (const line of p.lines) for (const l of doc.wrap(line, { font: "sans", size: 9, width: w })) { doc.text(x, py, l, { font: "sans", size: 9, color: GREY }); py += 12; }
    return py;
  };
  y = Math.max(party(M, v.from, KL - M - 24), party(KL, v.to, R - KL)) + 20;

  // The lines. The totals (and how to pay) stay with the last line: never alone on a page.
  const rows = v.totals;
  // How to pay, laid out: each method's title (bold), then its lines, a label before a value
  // wrapped beside it (a one-line method's name bold, a detail's grey); then the notes.
  // [{ x, text, font, color?, url? }] per printed line.
  const PW = R - M;
  const howToPay = [];
  for (const [i, p] of (v.notes?.methods || []).entries()) {
    if (i) howToPay.push(null); // a little space between methods
    if (p.title) howToPay.push([{ x: 0, text: p.title, font: "sans-bold" }]);
    for (const l of p.lines) {
      const lf = l.strong ? "sans-bold" : "sans", lw = l.label ? doc.widthOf(l.label, lf, 9) : 0;
      doc.wrap(l.text, { font: "sans", size: 9, width: PW - lw }).forEach((x, j) => howToPay.push([...(l.label && !j ? [{ x: 0, text: l.label.trimEnd(), font: lf, color: l.strong ? INK : GREY }] : []), { x: lw, text: x, font: "sans", url: l.url }]));
    }
  }
  const notes = v.notes?.text ? doc.wrap(v.notes.text, { font: "sans", size: 9, width: PW }) : [];
  if (howToPay.length && notes.length) howToPay.push(null);
  for (const l of notes) howToPay.push([{ x: 0, text: l, font: "sans" }]);
  const payH = howToPay.reduce((h, l) => h + (l ? 12 : 5), 0);
  const totalsH = 10 + rows.length * 16 + 44 + (howToPay.length ? 36 + payH : 0);
  const laid = v.lines.map((l) => {
    const lines = doc.wrap(l.text, { font: "sans", size: 9.5, width: textW });
    const detail = l.dates ? doc.wrap(l.dates, { font: "sans", size: 8, width: textW }) : [];
    return { l, lines, detail, h: 17 + lines.length * 12 + detail.length * 10 + 5 };
  });
  // A fixed fee: its table (description and its days, share, the month's fee, amount), alone.
  if (v.fee) {
    y = feeHead(y);
    for (const [i, l] of v.fee.lines.entries()) {
      const lines = doc.wrap(l.text, { font: "sans", size: 9.5, width: fw });
      const h = 26 + lines.length * 12 - (l.dates ? 0 : 4);
      if (i && y + h + (i === v.fee.lines.length - 1 ? totalsH : 0) > BOTTOM) y = nextPage();
      let ly = y + 17;
      for (const x of lines) { doc.text(M + 8, ly, x, { font: "sans", size: 9.5, color: INK }); ly += 12; }
      if (l.dates) doc.text(M + 8, ly, l.dates, { font: "sans", size: 8, color: GREY }); else ly -= 4;
      doc.text(fc.share, y + 17, l.share, { font: "sans", size: 9.5, color: GREY, align: "right" });
      doc.text(fc.monthly, y + 17, l.monthly, { font: "sans", size: 9.5, color: GREY, align: "right" });
      doc.text(fc.amount, y + 17, l.amount, { font: "sans", size: 9.5, color: INK, align: "right" });
      y = ly + 9;
      doc.line(M, y, R, y, { width: 0.5, color: HAIR });
    }
  }
  // Per hour: the period's line (one per rate), its description and the service period under it.
  if (!v.fee) y = tableHead(y);
  let top = true; // nothing on this page's table yet
  for (const [i, { l, lines, detail, h }] of laid.entries()) {
    if (!top && y + h + (i === laid.length - 1 ? totalsH : 0) > BOTTOM) y = nextPage();
    top = false;
    let ly = y + 17;
    for (const x of lines) { doc.text(cols.text, ly, x, { font: "sans", size: 9.5, color: INK }); ly += 12; }
    for (const x of detail) { doc.text(cols.text, ly, x, { font: "sans", size: 8, color: GREY }); ly += 10; }
    doc.text(cols.hours, y + 17, l.hours, { font: "sans", size: 9.5, color: INK, align: "right" });
    if (withRate) {
      doc.text(cols.rate, y + 17, l.rate, { font: "sans", size: 9.5, color: GREY, align: "right" });
      doc.text(cols.amount, y + 17, l.amount, { font: "sans", size: 9.5, color: INK, align: "right" });
    }
    y = ly + 3;
    doc.line(M, y, R, y, { width: 0.5, color: HAIR });
  }

  // The totals, right: the hours, the subtotal, each tax, a rule, the total due.
  if (y + totalsH > BOTTOM) y = nextPage() + 4; // only when even the last line can't make room
  const TL = R - 250;
  y += 10;
  for (const [label, value] of rows) { y += 16; doc.text(TL, y, label, { font: "sans", size: 9, color: GREY }); doc.text(R - 8, y, value, { font: "sans", size: 9.5, color: INK, align: "right" }); }
  y += 10;
  doc.line(TL, y, R, y, { width: 1, color: INK });
  y += 24;
  doc.text(TL, y, v.total[0], { font: "sans-bold", size: 10, color: INK });
  doc.text(R - 8, y + 1, v.total[1], { font: "sans-bold", size: 15, color: INK, align: "right" });
  y += 10;

  // How to pay: PAYMENT, the chosen methods (a link clickable), then the notes.
  if (howToPay.length) {
    y += 24;
    caps(doc, M, y, v.notes.label);
    y += 14;
    for (const line of howToPay) {
      if (!line) { y += 5; continue; }
      if (y > doc.H - 52) { y = continued(); }
      for (const s of line) {
        doc.text(M + s.x, y, s.text, { font: s.font, size: 9, color: s.url ? GREEN : s.color || INK });
        if (s.url) doc.link(M + s.x, y - 7, doc.widthOf(s.text, s.font, 9), 10, s.url);
      }
      y += 12;
    }
  }
  const record = inv.sessions.length ? m("invoiceRecord", { sessions: m("sessions", { n: inv.sessions.length }), root: inv.root.slice(0, 16) }) : "";
  // Signed: only a made invoice carries the proof (comment); a preview or draft never claims it.
  if (!preview) footnote(doc, { verify, signed: !!comment, record }, locale);
  if (preview) watermark(doc, "invoice");
  return doc.toBuffer({ comment });
}

// The invoice's one footer line: that it is digitally signed and timestamped (a made, signed
// invoice only), where to verify it (a link) and the record, small and grey; the page when there
// are several.
function footnote(doc, { verify, signed = false, record }, locale) {
  doc.eachPage((i, count) => {
    const y = doc.H - 40;
    let x = M;
    if (verify) {
      const label = `${signed ? `${t(locale, "signed")} · ` : ""}${t(locale, "verifyAt")} `, url = VERIFY_URL.replace("https://", "");
      doc.text(x, y, label, { font: "sans", size: 7.5, color: GREY });
      x += doc.widthOf(label, "sans", 7.5);
      doc.text(x, y, url, { font: "sans-bold", size: 7.5, color: GREEN });
      doc.link(x, y - 7, doc.widthOf(url, "sans-bold", 7.5), 10, VERIFY_URL);
      x += doc.widthOf(url, "sans-bold", 7.5);
      if (record) { doc.text(x, y, ` · ${record}`, { font: "sans", size: 7.5, color: GREY }); }
    }
    if (count > 1) doc.text(doc.W - M, y, t(locale, "page", { n: i + 1, count }), { font: "sans", size: 7.5, color: GREY, align: "right" });
  });
}

