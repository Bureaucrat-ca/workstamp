// The three documents, laid out like the website: typeset stationery, Workstub's green (#20583d)
// for the few things that should stand out.
//   timesheetXlsx: every entry (a session on a day): times, recorded and billable hours, amounts,
//                  totals as formulas
//   reportPdf:     the numbers and hours per day (lib/stats.mjs, drawn as vectors), then what
//                  was done, day by day, in plain words, for the client, with its evidence
//   invoicePdf:    the bill: a standard invoice
// Every document is made from entries alone (lib/deliver.mjs: dayEntries), so the same code runs
// on the contractor's computer and on the server.
import { rootOf } from "./sessions.mjs";
import { daysOf, firstLine, lineAmount, localDate, sessionsOf, totals, workText } from "./deliver.mjs";
import { xlsx } from "./xlsx.mjs";
import { totals as bookTotals, feeLines, feeOf, rateOf } from "./book.mjs";
import { pdf } from "./pdf.mjs";
import { formats, t } from "./i18n.mjs";
import { addressLines } from "./address.mjs";
import { excelDate, excelTime } from "./xlsx.mjs";
import { rowOf, stats } from "./stats.mjs";

const INK = [0.086, 0.086, 0.086], GREY = [0.416, 0.416, 0.392], HAIR = [0.866, 0.862, 0.835];
const GREEN = [32 / 255, 88 / 255, 61 / 255], TINT = [0.933, 0.953, 0.941];
const GOLD = [0.992, 0.953, 0.839], BROWN = [0.45, 0.34, 0.05]; // work added by hand: a tint of Workstub's gold (#f5c542)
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

// One line per entry (a piece of work on a day) with billable time. Entries that aren't billable
// are left off the bill but stay in the record (and the timesheet). Taxes apply to the subtotal.
// A fixed-fee client (lib/book.mjs: feeLines): the fee's lines (one per month: its days, share
// and amount) carry the money; the work's lines carry hours only (rate and amount null).
// fee: the fee's lines to bill (lib/book.mjs: openFeeLines); by default every day of the period's.
export function buildInvoice({ client, c, period, list, contractor, number, issued, currency, dueDays, taxes = [], notes, locale = "en-CA", fee: feeDue }) {
  const f = formats(locale), rate = rateOf(c);
  const lines = list.filter((e) => e.billable > 0).map((e) => (
    { date: e.date, session: e.short, hours: e.billable, rate, amount: rate ? lineAmount(e.billable, rate) : null, text: workIn(locale, e) || t(locale, "work"), detail: (e.summary || "").split("\n").slice(1).join(" ").trim() || undefined, ...(e.kind === "manual" ? { manual: true } : {}) }));
  const sessions = sessionsOf(list.filter((e) => e.kind !== "manual"));
  const iso = (d) => localDate(d);
  const { first, last } = daysOf(period);
  const fee = (feeDue ?? feeLines(c, first, last)).map((l) => ({ text: c.feeDescription || t(locale, "fixedFee"), ...l }));
  const sums = bookTotals(lines, rate, taxes, c.feePerYear != null ? fee.reduce((a, l) => a + l.amount, 0) : null);
  return {
    v: 1, number, issued: iso(issued), due: iso(new Date(issued.getTime() + dueDays * 864e5)), dueDays, currency,
    from: Object.fromEntries(Object.entries(contractor).filter(([, v]) => v != null && v !== "")), to: Object.fromEntries(Object.entries({ name: client, contact: c.contact, address: c.address, email: c.email, taxId: c.taxId }).filter(([, v]) => v)),
    locale, period: t(locale, "workFrom", { from: f.long(first), to: f.long(last) }), first, last,
    ...(c.feePerYear != null ? { fee } : {}), lines, rate, subtotal: sums.subtotal, taxes: sums.taxes, total: sums.total, ...(notes ? { notes } : {}),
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
// A fixed-fee client's has no rate or amount columns: its fee (lib/book.mjs: feeOf) is under the total.
export function timesheetXlsx({ client, c, period, list, comment, verify: verifiable = !!comment, locale = "en-CA", contractor = {}, currency = c.currency || "CAD" }) {
  const rate = rateOf(c), f = formats(locale), m = (k) => t(locale, k);
  const { first, last } = daysOf(period);
  const fee = feeOf(c, first, last);
  const h2 = (ms) => Math.round((ms / 3_600_000) * 100) / 100;
  const hm = (iso) => f.time(iso).replace(/\D+/g, ":").replace(/^:|:$/g, "");
  const HEAD = 6; // the header row; entries start under it
  const width = rate ? 9 : 7, lastCol = rate ? "I" : "G";
  const header = [m("date"), m("start"), m("end"), m("session"), m("description"), m("recordedH"), m("billableH"), ...(rate ? [m("rate"), m("amount")] : [])]
    .map((v, i) => ({ v, style: i >= 5 ? "brandRight" : "brand" }));
  const rows = list.map((e, i) => {
    const manual = e.kind === "manual", st = (name) => (i % 2 ? `${name}Stripe` : name);
    const blank = { v: "", style: st("cell") };
    return [{ v: excelDate(e.date), style: st("date") }, manual ? blank : { v: excelTime(hm(e.start)), style: st("time") }, manual ? blank : { v: excelTime(hm(e.end)), style: st("time") },
      { v: manual ? m("addedByHand") : e.short, style: st("muted") }, { v: workIn(locale, e), style: st("wrap") },
      manual ? blank : { v: h2(e.recorded), style: st("num") }, { v: e.billable, style: st("num") },
      ...(rate ? [{ v: rate, style: st("cash") }, { v: lineAmount(e.billable, rate), style: st("cash") }] : [])];
  });
  const from = HEAD + 1, to = HEAD + Math.max(1, list.length);
  const sum = totals(list, rate);
  const recordedTotal = Math.round(list.reduce((a, e) => a + h2(e.recorded) * 100, 0)) / 100;
  const total = [{ v: m("total"), style: "totalLabel" }, ...[1, 2, 3, 4].map(() => ({ v: "", style: "totalBlank" })),
    { f: `SUM(F${from}:F${to})`, v: recordedTotal, style: "totalHours" }, { f: `SUM(G${from}:G${to})`, v: sum.billable, style: "totalHours" },
    ...(rate ? [{ v: "", style: "totalBlank" }, { f: `SUM(I${from}:I${to})`, v: sum.amount, style: "totalMoney" }] : [])];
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
    { name: m("timesheet"), rows: [...top, header, ...rows, total, ...(fee != null ? [[{ v: c.feeDescription || m("fixedFee"), style: "totalLabel" }, ...[1, 2, 3, 4, 5].map(() => ({ v: "", style: "totalBlank" })), { v: fee, style: "totalMoney" }]] : [])], widths: [12, 8, 8, 17, 52, 16, 16, ...(rate ? [12, 14] : [])], header: false, freeze: HEAD, autoFilter: `A${HEAD}:${lastCol}${to}`,
      heights: { 1: 30, [HEAD]: 20 }, merge: [`A1:${String.fromCharCode(64 + Math.ceil(width / 2))}1`], print: { landscape: true, footer: `${m("timesheet")} · ${client}` }, printTitles: HEAD },
    { name: m("verification"), rows: verify, widths: [20, 72], header: false, heights: { 1: 30 }, print: { footer: `${m("timesheet")} · ${client}` } },
  ], { currency, proof: comment });
}

// --- PDF pieces ----------------------------------------------------------------------------

function caps(doc, x, y, text, opts = {}) {
  doc.text(x, y, text.toUpperCase(), { font: "sans-bold", size: 7, color: GREY, ...opts });
}

// At the foot of every page: where to verify the file (signed documents only, readable and a
// link), the record it's made from (small print), one line on what the records show, the page.
function footer(doc, { verify = false, record, note }, locale) {
  doc.eachPage((i, count) => {
    let y = doc.H - (verify ? 50 : 40);
    doc.line(M, y - 12, doc.W - M, y - 12, { width: 0.5, color: HAIR });
    if (verify) {
      const label = `${t(locale, "verifyAt")} `, url = VERIFY_URL.replace("https://", "");
      const w = doc.widthOf(label, "sans", 8);
      doc.text(M, y, label, { font: "sans", size: 8, color: GREY });
      doc.text(M + w, y, url, { font: "sans-bold", size: 8, color: GREEN });
      doc.link(M + w, y - 8, doc.widthOf(url, "sans-bold", 8), 11, VERIFY_URL);
      y += 11;
    }
    if (record) { doc.text(M, y, record, { font: "mono", size: 6.5, color: GREY }); y += 9; }
    doc.paragraph(M, y, note, { font: "sans", size: 6.5, color: GREY, width: doc.W - 2 * M - 70, leading: 9 });
    doc.text(doc.W - M, doc.H - (verify ? 50 : 40), t(locale, "page", { n: i + 1, count }), { font: "sans", size: 6.5, color: GREY, align: "right" });
  });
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
export function invoiceText(inv) {
  const locale = inv.locale || "en-CA", f = formats(locale), m = (k, v) => t(locale, k, v);
  const money = (n) => f.money(n, inv.currency);
  const withRate = inv.lines.some((l) => l.amount != null);
  const hours = inv.lines.reduce((a, l) => a + l.hours, 0);
  const from = inv.from || {}, to = inv.to || {};
  // Your name (your email when there is none yet), then your address on its lines, email, phone
  // and each registration; the client's name, then who to address, its address, email and tax id.
  const name = from.name || from.email || "";
  const values = once(inv.notes);
  values.see(name); values.see(to.name);
  const fromLines = values.keep([...addressLines(from.address), from.email, from.phone, ...(from.taxIds || []).map((x) => m("registration", { name: x.name, number: x.number }))]);
  const toLines = values.keep([to.contact ? m("attn", { name: to.contact }) : null, ...addressLines(to.address), to.email, to.taxId ? m("taxId", { id: to.taxId }) : null]);
  // A tax's number is printed with your registrations; on its row only when it isn't there.
  const registered = new Set((from.taxIds || []).map((x) => x.number));
  return {
    locale, currency: inv.currency, title: m("invoice"),
    facts: [...(inv.number ? [[m("invoiceNo"), inv.number]] : []), [m("date"), f.long(inv.issued)], ...(inv.due !== inv.issued ? [[m("dueDate"), f.long(inv.due)]] : []),
      [m("servicePeriod"), inv.first ? m("span", { from: f.long(inv.first), to: f.long(inv.last) }) : inv.period],
      ...(inv.dueDays != null ? [[m("terms"), inv.dueDays ? m("termsDays", { n: inv.dueDays }) : m("onReceipt")]] : [])],
    from: { label: m("from"), name, lines: fromLines.slice(0, 10) },
    to: { label: m("billedTo"), name: to.name, lines: toLines.slice(0, 10) },
    // A fixed fee: its lines (description, its days in small print unless they are the service
    // period's, share of the month, the month's fee, amount), then the work under its own heading,
    // hours only.
    ...(inv.fee ? { fee: { head: { description: m("description"), share: m("share"), monthly: m("monthlyFee"), amount: m("amount") }, ...(inv.lines.length ? { label: m("work") } : {}),
      lines: inv.fee.map((l) => ({ text: l.text, dates: l.from === inv.first && l.to === inv.last ? "" : m("span", { from: f.monthDay(l.from), to: f.long(l.to) }), share: `${l.days}/${l.of}`, monthly: money(l.monthly), amount: money(l.amount) })) } } : {}),
    head: { date: m("date"), description: m("description"), hours: m("hours"), ...(withRate ? { rate: m("rate"), amount: m("amount") } : {}) },
    // A day's date on its first line only.
    lines: inv.lines.map((l, i) => ({ date: i && inv.lines[i - 1].date === l.date ? "" : f.short(l.date), text: l.text, ...(l.detail ? { detail: l.detail } : {}), hours: f.h2(l.hours),
      ...(withRate ? { rate: l.rate != null ? money(l.rate) : "", amount: l.amount != null ? money(l.amount) : "" } : {}) })),
    // The hours (unless the total is in hours), the subtotal when taxes follow it, each tax.
    totals: [...(inv.lines.length && inv.total != null ? [[m("hours"), f.h2(hours)]] : []),
      ...(inv.total != null && inv.taxes?.length ? [[m("subtotal"), money(inv.subtotal)], ...inv.taxes.map((x) => [`${x.name} (${f.percent(x.rate)})${x.number && !registered.has(x.number) ? ` · ${x.number}` : ""}`, money(x.amount)])] : [])],
    total: [m("totalDueIn", { currency: inv.currency }), inv.total == null ? `${f.h2(hours)} h` : money(inv.total)],
    ...(inv.notes ? { notes: { label: m("payment"), text: inv.notes } } : {}),
  };
}

// A standard invoice, plain and dry: INVOICE top left, its number, date, due date, service period
// and terms top right; From and Bill to; the lines under a green header row; the hours, subtotal,
// each tax and the total due at the right; how to pay (your notes). One discreet footer line:
// where to verify it and the record it's made from (signed invoices, and a Professional's exact
// preview of one: verify), and the page when there are several.
const WHITE = [1, 1, 1];
export function invoicePdf(inv, { comment, preview = false, verify = !!comment } = {}) {
  const locale = inv.locale || "en-CA", m = (k, v) => t(locale, k, v);
  const v = invoiceText(inv);
  const doc = pdf({ size: "letter" });
  doc.meta({ title: `${m("invoice")} ${inv.number || ""}`.trim(), author: inv.from?.name || "", subject: m("invoiceFor", { client: inv.to.name }) });
  const R = doc.W - M, withRate = "rate" in v.head;
  const cols = { date: M + 8, text: M + 86, hours: withRate ? R - 170 : R - 8, rate: R - 90, amount: R - 8 };
  const textW = (withRate ? cols.hours - 60 : cols.hours - 70) - cols.text;
  const band = (y, cells) => {
    doc.rect(M, y, R - M, 22, { fill: GREEN });
    for (const [x, label, align] of cells) caps(doc, x, y + 14, label, { color: WHITE, size: 7.5, align });
    return y + 22;
  };
  const tableHead = (y) => band(y, [[cols.date, v.head.date], [cols.text, v.head.description], [cols.hours, v.head.hours, "right"], ...(withRate ? [[cols.rate, v.head.rate, "right"], [cols.amount, v.head.amount, "right"]] : [])]);
  // Later pages: a short head (who and which invoice), then the table goes on.
  const continued = () => {
    doc.page();
    doc.text(M, 66, v.from.name, { font: "sans-bold", size: 9, color: INK });
    doc.text(R, 66, `${v.title} ${inv.number || ""}`.trim(), { font: "sans", size: 9, color: GREY, align: "right" });
    doc.line(M, 76, R, 76, { width: 0.8, color: INK });
    return 92;
  };
  const nextPage = () => tableHead(continued());
  const BOTTOM = doc.H - 72; // where the footer starts
  doc.page();

  // INVOICE, and its facts: small grey labels, their values beside them.
  doc.text(M, 88, v.title.toUpperCase(), { font: "sans-bold", size: 28, color: INK }); // on the second fact's line
  const KL = R - 290, KV = KL + 100, kw = R - KV;
  let ky = 72;
  for (const [k, x] of v.facts) {
    caps(doc, KL, ky, k);
    const ls = doc.wrap(x, { font: "sans", size: 9, width: kw });
    ls.forEach((l, i) => doc.text(KV, ky + i * 12, l, { font: "sans", size: 9, color: INK }));
    ky += Math.max(1, ls.length) * 12 + 4;
  }

  // From and Bill to, side by side.
  let y = Math.max(ky, 100) + 26;
  const party = (x, p, w) => {
    caps(doc, x, y, p.label);
    let py = y + 17;
    for (const l of doc.wrap(p.name || "", { font: "sans-bold", size: 10.5, width: w })) { doc.text(x, py, l, { font: "sans-bold", size: 10.5, color: INK }); py += 13; }
    py += 1;
    for (const line of p.lines) for (const l of doc.wrap(line, { font: "sans", size: 9, width: w })) { doc.text(x, py, l, { font: "sans", size: 9, color: GREY }); py += 12; }
    return py;
  };
  y = Math.max(party(M, v.from, KL - M - 24), party(KL, v.to, R - KL)) + 24;

  // The lines. The totals (and how to pay) stay with the last line: never alone on a page.
  const rows = v.totals;
  const notes = v.notes ? doc.wrap(v.notes.text, { font: "sans", size: 9, width: R - M }) : [];
  const totalsH = 10 + rows.length * 16 + 44 + (notes.length ? 42 + notes.length * 12 : 0);
  const laid = v.lines.map((l) => {
    const lines = doc.wrap(l.text, { font: "sans", size: 9.5, width: textW });
    const detail = l.detail ? doc.wrap(l.detail, { font: "sans", size: 8, width: textW }) : [];
    return { l, lines, detail, h: 16 + lines.length * 12 + detail.length * 10 + 6 };
  });
  // A fixed fee: its table first (description and its days, share, the month's fee, amount),
  // then the work under a small heading, in hours.
  if (v.fee) {
    const fc = { share: R - 222, monthly: R - 104, amount: R - 8 }, fw = fc.share - 50 - M;
    y = band(y, [[M + 8, v.fee.head.description], [fc.share, v.fee.head.share, "right"], [fc.monthly, v.fee.head.monthly, "right"], [fc.amount, v.fee.head.amount, "right"]]);
    for (const l of v.fee.lines) {
      const lines = doc.wrap(l.text, { font: "sans", size: 9.5, width: fw });
      if (y + 30 + lines.length * 12 > BOTTOM) y = continued();
      let ly = y + 17;
      for (const x of lines) { doc.text(M + 8, ly, x, { font: "sans", size: 9.5, color: INK }); ly += 12; }
      if (l.dates) doc.text(M + 8, ly, l.dates, { font: "sans", size: 8, color: GREY }); else ly -= 4;
      doc.text(fc.share, y + 17, l.share, { font: "sans", size: 9.5, color: GREY, align: "right" });
      doc.text(fc.monthly, y + 17, l.monthly, { font: "sans", size: 9.5, color: GREY, align: "right" });
      doc.text(fc.amount, y + 17, l.amount, { font: "sans", size: 9.5, color: INK, align: "right" });
      y = ly + 9;
      doc.line(M, y, R, y, { width: 0.5, color: HAIR });
    }
    if (v.fee.label) {
      y += 28;
      if (y + 60 > BOTTOM) y = continued();
      caps(doc, M, y, v.fee.label, { size: 7.5 });
      y += 8;
    }
  }
  // The work's table (none when a fixed fee's invoice has no work).
  if (v.lines.length || !v.fee) y = tableHead(y);
  let top = true; // nothing on this page's table yet
  for (const [i, { l, lines, detail, h }] of laid.entries()) {
    if (!top && y + h + (i === laid.length - 1 ? totalsH : 0) > BOTTOM) y = nextPage();
    top = false;
    let ly = y + 17;
    if (l.date) doc.text(cols.date, ly, l.date, { font: "sans", size: 9, color: GREY });
    for (const x of lines) { doc.text(cols.text, ly, x, { font: "sans", size: 9.5, color: INK }); ly += 12; }
    for (const x of detail) { doc.text(cols.text, ly, x, { font: "sans", size: 8, color: GREY }); ly += 10; }
    doc.text(cols.hours, y + 17, l.hours, { font: "sans", size: 9.5, color: INK, align: "right" });
    if (withRate) {
      doc.text(cols.rate, y + 17, l.rate, { font: "sans", size: 9.5, color: GREY, align: "right" });
      doc.text(cols.amount, y + 17, l.amount, { font: "sans", size: 9.5, color: INK, align: "right" });
    }
    y = ly + 4;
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

  // How to pay.
  if (notes.length) {
    y += 30;
    caps(doc, M, y, v.notes.label);
    y += 14;
    for (const l of notes) { doc.text(M, y, l, { font: "sans", size: 9, color: INK }); y += 12; }
  }
  const record = inv.sessions.length ? m("invoiceRecord", { sessions: m("sessions", { n: inv.sessions.length }), root: inv.root.slice(0, 16) }) : "";
  if (!preview) footnote(doc, { verify, record }, locale);
  if (preview) watermark(doc, "invoice");
  return doc.toBuffer({ comment });
}

// The invoice's one footer line: where to verify it (a link) and the record, small and grey; the
// page when there are several.
function footnote(doc, { verify, record }, locale) {
  doc.eachPage((i, count) => {
    const y = doc.H - 40;
    let x = M;
    if (verify) {
      const label = `${t(locale, "verifyAt")} `, url = VERIFY_URL.replace("https://", "");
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

// --- Charts, drawn in the PDF as vectors ---------------------------------------------------

// A clean top for an axis: 1, 2, 2.5 or 5 times a power of ten, at or above the largest value.
const niceMax = (v) => { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= v - 1e-9); };
const fmtTick = (f, v) => (Number.isInteger(v) ? String(v) : f.h2(v).replace(/0$/, ""));

// Columns from a baseline: values [{ label?, value }], a few gridlines and their values on the
// left, labels under the columns (every `every`th), the largest value over its column.
function columns(doc, f, { x, y, w, h, values, every = 1, color = GREEN, unit = "h" }) {
  const top = niceMax(Math.max(...values.map((v) => v.value), 0));
  const left = x + 22, plotW = w - 22, base = y + h;
  for (const k of [0, 0.5, 1]) {
    const gy = base - k * h;
    doc.line(left, gy, x + w, gy, { width: k ? 0.4 : 0.8, color: k ? HAIR : GREY });
    doc.text(left - 5, gy + 2.5, fmtTick(f, top * k), { font: "sans", size: 6.5, color: GREY, align: "right" });
  }
  const slot = plotW / values.length, bw = Math.min(24, Math.max(2, slot - 2));
  const peak = values.reduce((best, v, i) => (v.value > (values[best]?.value ?? -1) ? i : best), -1);
  values.forEach((v, i) => {
    const bx = left + i * slot + (slot - bw) / 2, bh = (v.value / top) * h;
    if (bh > 0) doc.bar(bx, base - bh, bw, bh, Math.min(4, bw / 2), { fill: color });
    if (v.label && i % every === 0) doc.text(bx + bw / 2, base + 10, v.label, { font: "sans", size: 6.5, color: GREY, align: "center" });
    if (i === peak && v.value > 0) doc.text(bx + bw / 2, base - bh - 4, `${fmtTick(f, Math.round(v.value * 100) / 100)} ${unit}`, { font: "sans-bold", size: 7, color: INK, align: "center" });
  });
}

// --- Work report PDF -----------------------------------------------------------------------

// title: "timesheet" renders a preview of the timesheet this way (the .xlsx can't carry a watermark).
// rate, currency, taxes: for the amount among the numbers (none without a rate).
export function reportPdf({ client, contractor, period, list, root = rootOf(sessionsOf(list)), comment, verify = !!comment, locale = "en-CA", preview = false, title = "report", rate = null, currency = "CAD", taxes = [] }) {
  const f = formats(locale), m = (k, v) => t(locale, k, v);
  const { first, last } = daysOf(period);
  const doc = pdf({ size: "letter" });
  doc.meta({ title: m("reportTitle", { client }), author: contractor.name || "", subject: m("workFrom", { from: first, to: last }) });
  const R = doc.W - M;
  const top = () => {
    doc.page();
    caps(doc, M, 62, m(title), { size: 7.5 });
    doc.text(R, 62, contractor.name || "", { font: "sans", size: 8.5, color: GREY, align: "right" });
    doc.line(M, 72, R, 72, { width: 1.2, color: INK });
  };
  const s = stats(list.map(rowOf), { from: first, to: last, rate, taxes });

  // Page 1: the numbers.
  top();
  doc.text(M, 114, client, { font: "serif", size: 30, color: INK });
  doc.text(M, 134, m("span", { from: f.long(first), to: f.long(last) }), { font: "sans", size: 10, color: GREY });

  const tiles = [[m("hours"), f.h2(s.hours)], ...(s.money ? [[m("amount"), f.money(s.money.subtotal, currency), taxes.length ? m("beforeTaxes") : ""]] : []), [m("sessionsLabel"), String(s.sessions)], [m("daysWorked"), String(s.daysWorked)]];
  const gap = 10, tw = (R - M - gap * (tiles.length - 1)) / tiles.length;
  tiles.forEach(([label, value, note], i) => {
    const tx = M + i * (tw + gap);
    doc.roundRect(tx, 158, tw, 62, 6, { fill: TINT });
    caps(doc, tx + 12, 176, label);
    doc.text(tx + 12, 204, value, { font: "sans-bold", size: value.length > 11 ? 15 : 20, color: GREEN });
    if (note) doc.text(tx + 12, 215, note, { font: "sans", size: 6.5, color: GREY });
  });
  const facts = [[m("avgPerDay"), `${f.h2(s.avgPerDay)} h`], [m("longestDay"), s.longest ? `${f.dayMonth(s.longest.date)} · ${f.h2(s.longest.hours)} h` : "—"],
    // Recorded time and work added by hand side by side, never as a percentage of each other
    // (hours added by hand have no recorded time: 8 h over 6 recorded minutes read as 8,000%).
    [m("recordedLabel"), `${f.h2(s.recorded)} h`], [m("addedByHandLabel"), `${f.h2(s.manual)} h`]];
  facts.forEach(([k, v], i) => {
    const fx = M + (i % 2) * 260, fy = 244 + Math.floor(i / 2) * 16;
    doc.text(fx, fy, k, { font: "sans", size: 9, color: GREY });
    doc.text(fx + 240, fy, v, { font: "sans-bold", size: 9, color: INK, align: "right" });
  });

  // Hours per day, across the period.
  doc.text(M, 300, m("hoursPerDay"), { font: "sans-bold", size: 10, color: INK });
  const daysN = s.byDay.length;
  columns(doc, f, { x: M, y: 316, w: R - M, h: 110, every: daysN > 21 ? 7 : daysN > 10 ? 2 : 1, values: s.byDay.map((d, i) => ({ value: d.hours, label: daysN > 21 && i % 7 ? "" : f.dayMonth(d.date) })) });

  // Then the work, day by day, on the same page while it fits. Each entry: what was done, its
  // evidence (session, agent, files changed, recorded time) or a mark that it was added by hand,
  // and the hours billed. A day's heading never ends a page: it moves with its first entry, and
  // a day that runs on repeats its heading.
  const BOTTOM = doc.H - 84, textW = R - M - 90;
  let y = 478;
  doc.text(M, y, m("workByDay"), { font: "serif", size: 18, color: INK });
  y += 4;
  const byDay = new Map();
  for (const e of list) byDay.set(e.date, [...(byDay.get(e.date) || []), e]);
  const laid = (e) => {
    const head = doc.wrap(workIn(locale, e), { font: "sans", size: 9.5, width: textW });
    const rest = (e.summary || "").split("\n").slice(1).join(" ").trim();
    const more = rest ? doc.wrap(rest, { font: "sans", size: 8.5, width: textW }) : [];
    return { e, head, more, h: head.length * 12 + more.length * 11 + 26 };
  };
  const dayHead = (date, total) => {
    y += 22;
    doc.text(M, y, f.weekdayLong(date), { font: "sans-bold", size: 10.5, color: INK });
    if (total != null) doc.text(R, y, `${f.h2(total)} h`, { font: "sans-bold", size: 10, color: GREEN, align: "right" });
    y += 6;
    doc.line(M, y, R, y, { width: 0.8, color: INK });
  };
  for (const [date, items] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    const rows = items.map(laid);
    if (y + 28 + rows[0].h > BOTTOM) { top(); y = 84; }
    dayHead(date, items.reduce((a, e) => a + e.billable, 0));
    for (const { e, head, more, h } of rows) {
      if (y + h > BOTTOM) { top(); y = 84; dayHead(date, null); }
      let ly = y + 16;
      for (const l of head) { doc.text(M + 12, ly, l, { font: "sans", size: 9.5, color: INK }); ly += 12; }
      for (const l of more) { doc.text(M + 12, ly, l, { font: "sans", size: 8.5, color: GREY }); ly += 11; }
      if (e.kind === "manual") {
        const tag = m("addedByHand").toUpperCase(), tw = doc.widthOf(tag, "sans-bold", 6.5) + 10;
        doc.roundRect(M + 12, ly - 6, tw, 11, 2, { fill: GOLD });
        doc.text(M + 17, ly + 2, tag, { font: "sans-bold", size: 6.5, color: BROWN });
      } else {
        const evidence = [e.short, e.agent, e.files ? m("files", { n: e.files }) : "", e.recorded ? m("hRecorded", { h: f.h2(Math.round(e.recorded / 36e3) / 100) }) : ""].filter(Boolean).join(" · ");
        doc.text(M + 12, ly + 1, evidence, { font: "mono", size: 7, color: GREY });
      }
      doc.text(R, y + 16, e.billable > 0 ? `${f.h2(e.billable)} h` : m("notBilled"), { font: "sans", size: 9.5, color: e.billable > 0 ? INK : GREY, align: "right" });
      y = ly + 9;
      doc.line(M + 12, y, R, y, { width: 0.4, color: HAIR });
    }
  }
  footer(doc, { verify: verify && !preview, record: m("reportRecord", { root: root.slice(0, 16) }), note: m("reportFooter") }, locale);
  if (preview) watermark(doc, "document");
  return doc.toBuffer({ comment });
}
