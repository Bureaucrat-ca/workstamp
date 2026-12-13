// The three documents, laid out like the website: typeset stationery, green only as ink.
//   timesheetXlsx: every entry (a session on a day), recorded and billable hours
//   reportPdf:     what was done in the period, in plain words, for the client
//   invoicePdf:    the bill
// Every document is made from entries alone (lib/deliver.mjs: dayEntries), so the same code runs
// on the contractor's computer and on the server.
import { rootOf } from "./sessions.mjs";
import { daysOf, firstLine, lineAmount, localDate, sessionsOf, totals, workText } from "./deliver.mjs";
import { xlsx } from "./xlsx.mjs";
import { totals as bookTotals } from "./book.mjs";
import { pdf } from "./pdf.mjs";
import { formats, t } from "./i18n.mjs";

const INK = [0.086, 0.086, 0.086], GREY = [0.416, 0.416, 0.392], HAIR = [0.866, 0.862, 0.835], GREEN = [0.047, 0.42, 0.298];
const M = 54; // margin
// The work a session did, when nobody summarized it: dayEntries writes it in English
// ("12 tool calls across 3 files"); said again in the document's language.
const WORK = /^(\d+) tool calls? across (\d+) files?$/;
const workIn = (locale, e) => {
  const text = workText(e), m = WORK.exec(text || "");
  return m ? t(locale, "workDone", { calls: t(locale, "toolCalls", { n: +m[1] }), files: t(locale, "acrossFiles", { n: +m[2] }) }) : text;
};

// --- Invoice data --------------------------------------------------------------------------

// One line per entry (a piece of work on a day) with billable time. Entries that aren't billable
// are left off the bill but stay in the record (and the timesheet). Taxes apply to the subtotal.
export function buildInvoice({ client, c, period, list, contractor, number, issued, currency, dueDays, taxes = [], notes, locale = "en-CA" }) {
  const f = formats(locale);
  const lines = list.filter((e) => e.billable > 0).map((e) => (
    { date: e.date, session: e.short, hours: e.billable, amount: c.rate ? lineAmount(e.billable, c.rate) : null, text: workIn(locale, e) || t(locale, "work"), detail: (e.summary || "").split("\n").slice(1).join(" ").trim() || undefined, ...(e.kind === "manual" ? { manual: true } : {}) }));
  const sessions = sessionsOf(list.filter((e) => e.kind !== "manual"));
  const iso = (d) => localDate(d);
  const sums = bookTotals(lines, c.rate, taxes);
  return {
    v: 1, number, issued: iso(issued), due: iso(new Date(issued.getTime() + dueDays * 864e5)), currency,
    from: Object.fromEntries(Object.entries(contractor).filter(([, v]) => v != null && v !== "")), to: Object.fromEntries(Object.entries({ name: client, contact: c.contact, address: c.address, taxId: c.taxId }).filter(([, v]) => v)),
    locale, period: t(locale, "workFrom", { from: f.long(daysOf(period).first), to: f.long(daysOf(period).last) }),
    lines, rate: c.rate || null, subtotal: sums.subtotal, taxes: sums.taxes, total: sums.total, ...(notes ? { notes } : {}),
    sessions: sessions.map((s) => [s.id, s.chain.head]), root: rootOf(sessions),
  };
}

// --- Timesheet -----------------------------------------------------------------------------

export function timesheetXlsx({ client, c, period, list, comment, locale = "en-CA" }) {
  const rate = c.rate, f = formats(locale), m = (k) => t(locale, k);
  const header = [m("date"), m("start"), m("end"), m("session"), m("agent"), m("work"), m("recordedH"), m("billableH"), ...(rate ? [m("rate"), m("amount")] : [])];
  // Each column's total is the sum of what its rows show.
  const h2 = (ms) => Math.round((ms / 3_600_000) * 100) / 100;
  const rows = list.map((e) => [e.date, e.kind === "manual" ? "" : f.time(e.start), e.kind === "manual" ? "" : f.time(e.end), e.short, e.agent, workIn(locale, e),
    { v: h2(e.recorded), style: "hours" }, { v: e.billable, style: "hours" },
    ...(rate ? [{ v: rate, style: "money" }, { v: lineAmount(e.billable, rate), style: "money" }] : [])]);
  const sum = totals(list, rate);
  rows.push([]);
  rows.push([{ v: m("total"), style: "bold" }, "", "", "", "", "", { v: Math.round(list.reduce((a, e) => a + h2(e.recorded) * 100, 0)) / 100, style: "hours" }, { v: sum.billable, style: "hours" }, ...(rate ? ["", { v: sum.amount, style: "total" }] : [])]);
  const about = [
    [m("client"), client], [m("period"), t(locale, "range", { from: f.short(daysOf(period).first), to: f.short(daysOf(period).last) })], [m("entries"), list.length],
    [m("billableHours"), sum.billable], ...(rate ? [[m("rate"), rate], [m("amount"), sum.amount]] : []), ["", ""],
    [m("aboutRecorded"), ""],
    [m("aboutBillable"), ""],
    [m("record"), rootOf(sessionsOf(list))],
  ];
  return xlsx([
    { name: m("timesheet"), rows: [header, ...rows], widths: [11, 7, 7, 10, 12, 56, 13, 13, ...(rate ? [9, 11] : [])] },
    { name: m("about"), rows: about, widths: [18, 70], header: false },
  ], { comment });
}

// --- PDF pieces ----------------------------------------------------------------------------

function caps(doc, x, y, text, opts = {}) {
  doc.text(x, y, text.toUpperCase(), { font: "mono-bold", size: 7.5, color: GREY, ...opts });
}

function footer(doc, text) {
  doc.line(M, doc.H - 52, doc.W - M, doc.H - 52, { width: 0.5, color: HAIR });
  doc.paragraph(M, doc.H - 40, text, { font: "mono", size: 7, color: GREY, width: doc.W - 2 * M, leading: 10 });
}

// A preview (free accounts): "PREVIEW" across every page and one line at its foot, so it can't
// pass for the real document. It carries no proof and no invoice number.
function watermark(doc, what) {
  doc.eachPage(() => {
    doc.group({ rotate: 45, origin: [doc.W / 2, doc.H / 2], opacity: 0.13 }, () => doc.text(doc.W / 2, doc.H / 2 + 40, "PREVIEW", { font: "sans-bold", size: 130, color: [0.8, 0.1, 0.1], align: "center" }));
    doc.rect(0, doc.H - 22, doc.W, 22, { fill: [1, 0.93, 0.85] });
    doc.text(doc.W / 2, doc.H - 8, `Preview \u2014 not a valid ${what}. Upgrade to Workstub Professional to issue it.`, { font: "sans-bold", size: 8.5, color: [0.6, 0.1, 0.1], align: "center" });
  });
}

// --- Invoice PDF ---------------------------------------------------------------------------

export function invoicePdf(inv, { comment, preview = false } = {}) {
  const locale = inv.locale || "en-CA", f = formats(locale), m = (k, v) => t(locale, k, v);
  const money = (n) => f.money(n, inv.currency);
  const doc = pdf({ size: "letter" });
  doc.meta({ title: `${m("invoice")} ${inv.number}`, author: inv.from?.name || "", subject: m("invoiceFor", { client: inv.to.name }) });
  const R = doc.W - M;
  // Your details under your name: address, contact, tax registrations (at most 7 lines).
  const about = [inv.from?.address, [inv.from?.email, inv.from?.phone].filter(Boolean).join(" · "), ...(inv.from?.taxIds || []).map((t) => `${t.name} ${t.number}`)].filter(Boolean).join("\n").split("\n").slice(0, 7);
  const rule = Math.max(116, 88 + about.length * 10 + 4);
  const lift = rule - 116;
  const top = () => {
    doc.page();
    doc.text(M, 72, inv.from?.name || "", { font: "serif", size: 20, color: INK });
    about.forEach((l, i) => doc.text(M, 88 + i * 10, l, { font: "mono", size: 8, color: GREY }));
    caps(doc, R, 62, m("invoice"), { align: "right" });
    doc.text(R, 76, m("number", { n: inv.number }), { font: "mono", size: 8.5, color: INK, align: "right" });
    doc.text(R, 88, m("issued", { date: f.long(inv.issued) }), { font: "mono", size: 8.5, color: GREY, align: "right" });
    doc.text(R, 100, m("due", { date: f.long(inv.due) }), { font: "mono", size: 8.5, color: GREY, align: "right" });
    doc.line(M, rule, R, rule, { width: 1.4, color: INK });
  };
  top();
  caps(doc, M, 146 + lift, m("billedTo"));
  doc.text(M, 176 + lift, inv.to.name, { font: "serif", size: 28, color: INK });
  let ty = 194 + lift;
  for (const l of [...(inv.to.contact ? [m("attn", { name: inv.to.contact })] : []), ...(inv.to.address || "").split("\n").filter(Boolean), ...(inv.to.taxId ? [m("taxId", { id: inv.to.taxId })] : [])].slice(0, 6)) { doc.text(M, ty, l, { font: "sans", size: 9, color: GREY }); ty += 12; }
  doc.text(M, ty, inv.period, { font: "sans", size: 9.5, color: GREY });
  const cols = { work: M, hours: R - 92, amount: R };
  const head = (y) => {
    caps(doc, cols.work, y, m("work"));
    caps(doc, cols.hours, y, m("hours"), { align: "right" });
    caps(doc, cols.amount, y, m("amount"), { align: "right" });
    doc.line(M, y + 7, R, y + 7, { width: 0.8, color: INK });
    return y + 7;
  };
  let y = head(ty + 36);
  const textW = cols.hours - 60 - M;
  for (const l of inv.lines) {
    const lines = doc.wrap(l.text, { font: "sans", size: 10, width: textW });
    const detail = l.detail ? doc.wrap(l.detail, { font: "sans", size: 8.5, width: textW }) : [];
    const h = 16 + lines.length * 13 + detail.length * 11 + 12;
    if (y + h > doc.H - 170) { top(); y = head(146 + lift); }
    let ly = y + 17;
    for (const t of lines) { doc.text(M, ly, t, { font: "sans", size: 10, color: INK }); ly += 13; }
    for (const t of detail) { doc.text(M, ly, t, { font: "sans", size: 8.5, color: GREY }); ly += 11; }
    doc.text(M, ly + 1, l.manual ? f.short(l.date) : `${f.short(l.date)} · ${l.session}`, { font: "mono", size: 7.5, color: GREY });
    doc.text(cols.hours, y + 17, f.h2(l.hours), { font: "mono", size: 9.5, color: GREY, align: "right" });
    if (l.amount != null) doc.text(cols.amount, y + 17, money(l.amount), { font: "mono", size: 9.5, color: INK, align: "right" });
    y = ly + 9;
    doc.line(M, y, R, y, { width: 0.5, color: HAIR });
  }
  const taxLines = inv.total != null ? [[m("subtotal"), inv.subtotal], ...(inv.taxes || []).map((t) => [`${t.name} ${f.percent(t.rate)}${t.number ? ` · ${t.number}` : ""}`, t.amount])] : [];
  if (y + (inv.taxes?.length ? taxLines.length * 14 + 10 : 0) > doc.H - 190) { top(); y = 146 + lift; }
  if (inv.taxes?.length) {
    y += 8;
    for (const [label, amount] of taxLines) { y += 14; doc.text(cols.hours, y, label, { font: "sans", size: 9, color: GREY, align: "right" }); doc.text(cols.amount, y, money(amount), { font: "mono", size: 9.5, color: INK, align: "right" }); }
    y += 8;
  }
  doc.line(M, y + 1, R, y + 1, { width: 1.4, color: INK });
  const hours = inv.lines.reduce((a, l) => a + l.hours, 0);
  caps(doc, M, y + 26, m("totalDue", { currency: inv.currency }));
  doc.text(M, y + 40, inv.rate ? m("hoursAt", { hours: f.hours(hours), rate: money(inv.rate) }) : f.hours(hours), { font: "sans", size: 9, color: GREY });
  doc.text(R, y + 38, inv.total == null ? `${f.h2(hours)} h` : money(inv.total), { font: "serif", size: 30, color: INK, align: "right" });
  if (inv.notes) doc.paragraph(M, y + 70, inv.notes, { font: "sans", size: 8.5, color: GREY, width: R - M, leading: 11 });
  footer(doc, m("invoiceFooter", { sessions: m("sessions", { n: inv.sessions.length }), byHand: inv.lines.some((l) => l.manual) ? m("byHand") : "", root: inv.root.slice(0, 16) }));
  if (preview) watermark(doc, "invoice");
  return doc.toBuffer({ comment });
}

// --- Work report PDF -----------------------------------------------------------------------

// title: "timesheet" renders a preview of the timesheet this way (the .xlsx can't carry a watermark).
export function reportPdf({ client, contractor, period, list, root = rootOf(sessionsOf(list)), comment, locale = "en-CA", preview = false, title = "report" }) {
  const f = formats(locale), m = (k, v) => t(locale, k, v);
  const { first, last } = daysOf(period);
  const doc = pdf({ size: "letter" });
  doc.meta({ title: m("reportTitle", { client }), author: contractor.name || "", subject: m("workFrom", { from: first, to: last }) });
  const R = doc.W - M;
  const top = () => {
    doc.page();
    caps(doc, M, 62, m(title));
    doc.text(R, 62, contractor.name || "", { font: "mono", size: 8.5, color: GREY, align: "right" });
    doc.line(M, 74, R, 74, { width: 1.4, color: INK });
  };
  top();
  doc.text(M, 118, client, { font: "serif", size: 30, color: INK });
  doc.text(M, 138, m("span", { from: f.long(first), to: f.long(last) }), { font: "sans", size: 10, color: GREY });
  const sum = totals(list);
  const days = new Set(list.map((e) => e.date)).size;
  const bySession = [...list.reduce((m, e) => { const x = m.get(e.session) || { e, hours: 0, dates: [] }; x.hours += e.billable; x.dates.push(e.date); m.set(e.session, x); return m; }, new Map()).values()];
  let y = doc.paragraph(M, 172, m("reportSummary", { pieces: m("pieces", { n: bySession.length }), days: m("days", { n: days }), hours: f.hours(sum.billable) }), { font: "serif", size: 15, width: R - M, leading: 20, color: INK });

  const section = (title) => {
    if (y > doc.H - 160) { top(); y = 110; }
    y += 14;
    doc.line(M, y, R, y, { width: 0.8, color: INK });
    doc.text(M, y + 24, title, { font: "serif", size: 16, color: INK });
    y += 40;
  };
  section(m("whatWasDone"));
  const textW = R - M - 150;
  for (const { e, hours, dates } of bySession) {
    const head = workIn(locale, e);
    const rest = (e.summary || "").split("\n").slice(1).join(" ").trim();
    const lines = doc.wrap(head, { font: "sans-bold", size: 10, width: textW });
    const more = rest ? doc.wrap(rest, { font: "sans", size: 9.5, width: textW }) : [];
    const h = lines.length * 13 + more.length * 12 + 24;
    if (y + h > doc.H - 80) { top(); y = 110; }
    doc.text(M, y + 2, f.days(dates[0], dates.at(-1)), { font: "mono", size: 8, color: GREY });
    let ly = y + 2;
    for (const l of lines) { doc.text(M + 110, ly, l, { font: "sans-bold", size: 10, color: INK }); ly += 13; }
    for (const l of more) { doc.text(M + 110, ly, l, { font: "sans", size: 9.5, color: INK }); ly += 12; }
    doc.text(M + 110, ly + 1, `${m("files", { n: e.files })}${e.agent ? ` · ${e.agent}` : ""}`, { font: "mono", size: 7.5, color: GREY });
    doc.text(R, y + 2, `${f.h2(hours)} h`, { font: "mono", size: 9, color: GREY, align: "right" });
    y = ly + 12;
    doc.line(M + 110, y - 4, R, y - 4, { width: 0.5, color: HAIR });
    y += 6;
  }
  footer(doc, m("reportFooter", { root: root.slice(0, 16) }));
  if (preview) watermark(doc, "document");
  return doc.toBuffer({ comment });
}
