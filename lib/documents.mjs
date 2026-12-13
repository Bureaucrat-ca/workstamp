// The three documents, laid out like the website: typeset stationery, green only as ink.
//   timesheetXlsx: every entry (a session on a day), recorded and billable hours
//   reportPdf:     what was done in the period, in plain words, for the client
//   invoicePdf:    the bill
// Every document is made from entries alone (lib/deliver.mjs: dayEntries), so the same code runs
// on the contractor's computer and on the server.
import { rootOf } from "./sessions.mjs";
import { firstLine, localDate, sessionsOf, totals, workText } from "./deliver.mjs";
import { xlsx } from "./xlsx.mjs";
import { totals as bookTotals } from "./book.mjs";
import { pdf } from "./pdf.mjs";

const INK = [0.086, 0.086, 0.086], GREY = [0.416, 0.416, 0.392], HAIR = [0.866, 0.862, 0.835], GREEN = [0.047, 0.42, 0.298];
const M = 54; // margin
const time = (iso) => new Date(iso).toLocaleTimeString("en-CA", { hour: "2-digit", minute: "2-digit", hour12: false });
const nice = (d) => new Date(d.length === 10 ? d + "T12:00" : d).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
const lastDay = (until) => localDate(new Date(Date.parse(until) - 1));
const money = (n, cur) => new Intl.NumberFormat("en-CA", { style: "currency", currency: cur || "CAD", currencyDisplay: "narrowSymbol" }).format(n);
const h2 = (n) => n.toFixed(2);

// --- Invoice data --------------------------------------------------------------------------

// One line per entry (a piece of work on a day) with billable time. Entries that aren't billable
// are left off the bill but stay in the record (and the timesheet). Taxes apply to the subtotal.
export function buildInvoice({ client, c, period, list, contractor, number, issued, currency, dueDays, taxes = [], notes }) {
  const lines = list.filter((e) => e.billable > 0).map((e) => (
    { date: e.date, session: e.short, hours: e.billable, amount: c.rate ? Math.round(e.billable * c.rate * 100) / 100 : null, text: workText(e) || "Work", detail: (e.summary || "").split("\n").slice(1).join(" ").trim() || undefined, ...(e.kind === "manual" ? { manual: true } : {}) }));
  const sessions = sessionsOf(list.filter((e) => e.kind !== "manual"));
  const iso = (d) => localDate(d);
  const sums = bookTotals(lines, c.rate, taxes);
  return {
    v: 1, number, issued: iso(issued), due: iso(new Date(issued.getTime() + dueDays * 864e5)), currency,
    from: Object.fromEntries(Object.entries(contractor).filter(([, v]) => v != null && v !== "")), to: Object.fromEntries(Object.entries({ name: client, address: c.address, taxId: c.taxId }).filter(([, v]) => v)),
    period: `Work from ${nice(localDate(period.from))} to ${nice(lastDay(period.until))}`,
    lines, rate: c.rate || null, subtotal: sums.subtotal, taxes: sums.taxes, total: sums.total, ...(notes ? { notes } : {}),
    sessions: sessions.map((s) => [s.id, s.chain.head]), root: rootOf(sessions),
  };
}

// --- Timesheet -----------------------------------------------------------------------------

export function timesheetXlsx({ client, c, period, list, comment }) {
  const rate = c.rate;
  const header = ["Date", "Start", "End", "Session", "Agent", "Work", "Recorded h", "Billable h", ...(rate ? ["Rate", "Amount"] : [])];
  const rows = list.map((e) => [e.date, e.kind === "manual" ? "" : time(e.start), e.kind === "manual" ? "" : time(e.end), e.short, e.agent, workText(e),
    { v: Math.round((e.recorded / 3_600_000) * 100) / 100, style: "hours" }, { v: e.billable, style: "hours" },
    ...(rate ? [{ v: rate, style: "money" }, { v: Math.round(e.billable * rate * 100) / 100, style: "money" }] : [])]);
  const t = totals(list, rate);
  rows.push([]);
  rows.push([{ v: "Total", style: "bold" }, "", "", "", "", "", { v: Math.round((t.recorded / 3_600_000) * 100) / 100, style: "hours" }, { v: t.billable, style: "hours" }, ...(rate ? ["", { v: t.amount, style: "total" }] : [])]);
  const about = [
    ["Client", client], ["Period", `${localDate(period.from)} to ${lastDay(period.until)}`], ["Entries", list.length],
    ["Billable hours", t.billable], ...(rate ? [["Rate", rate], ["Amount", t.amount]] : []), ["", ""],
    ["Recorded hours are active time in coding sessions: pauses over 10 minutes aren't counted.", ""],
    ["Billable hours start as recorded time rounded to the quarter hour; the contractor may change them.", ""],
    ["Record", rootOf(sessionsOf(list))],
  ];
  return xlsx([
    { name: "Timesheet", rows: [header, ...rows], widths: [11, 7, 7, 10, 12, 56, 11, 11, ...(rate ? [9, 11] : [])] },
    { name: "About", rows: about, widths: [16, 70], header: false },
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

// --- Invoice PDF ---------------------------------------------------------------------------

export function invoicePdf(inv, { comment } = {}) {
  const doc = pdf({ size: "letter" });
  doc.meta({ title: `Invoice ${inv.number}`, author: inv.from?.name || "", subject: `Invoice for ${inv.to.name}` });
  const R = doc.W - M;
  // Your details under your name: address, contact, tax registrations (at most 7 lines).
  const about = [inv.from?.address, [inv.from?.email, inv.from?.phone].filter(Boolean).join(" · "), ...(inv.from?.taxIds || []).map((t) => `${t.name} ${t.number}`)].filter(Boolean).join("\n").split("\n").slice(0, 7);
  const rule = Math.max(116, 88 + about.length * 10 + 4);
  const lift = rule - 116;
  const top = () => {
    doc.page();
    doc.text(M, 72, inv.from?.name || "", { font: "serif", size: 20, color: INK });
    about.forEach((l, i) => doc.text(M, 88 + i * 10, l, { font: "mono", size: 8, color: GREY }));
    caps(doc, R, 62, "Invoice", { align: "right" });
    doc.text(R, 76, `No. ${inv.number}`, { font: "mono", size: 8.5, color: INK, align: "right" });
    doc.text(R, 88, `Issued ${nice(inv.issued)}`, { font: "mono", size: 8.5, color: GREY, align: "right" });
    doc.text(R, 100, `Due ${nice(inv.due)}`, { font: "mono", size: 8.5, color: GREY, align: "right" });
    doc.line(M, rule, R, rule, { width: 1.4, color: INK });
  };
  top();
  caps(doc, M, 146 + lift, "Billed to");
  doc.text(M, 176 + lift, inv.to.name, { font: "serif", size: 28, color: INK });
  let ty = 194 + lift;
  for (const l of [...(inv.to.address || "").split("\n").filter(Boolean), ...(inv.to.taxId ? [`Tax ID ${inv.to.taxId}`] : [])].slice(0, 5)) { doc.text(M, ty, l, { font: "sans", size: 9, color: GREY }); ty += 12; }
  doc.text(M, ty, inv.period, { font: "sans", size: 9.5, color: GREY });
  const cols = { work: M, hours: R - 92, amount: R };
  const head = (y) => {
    caps(doc, cols.work, y, "Work");
    caps(doc, cols.hours, y, "Hours", { align: "right" });
    caps(doc, cols.amount, y, "Amount", { align: "right" });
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
    doc.text(M, ly + 1, l.manual ? nice(l.date) : `${nice(l.date)} · ${l.session}`, { font: "mono", size: 7.5, color: GREY });
    doc.text(cols.hours, y + 17, h2(l.hours), { font: "mono", size: 9.5, color: GREY, align: "right" });
    if (l.amount != null) doc.text(cols.amount, y + 17, money(l.amount, inv.currency), { font: "mono", size: 9.5, color: INK, align: "right" });
    y = ly + 9;
    doc.line(M, y, R, y, { width: 0.5, color: HAIR });
  }
  const taxLines = inv.total != null ? [["Subtotal", inv.subtotal], ...(inv.taxes || []).map((t) => [`${t.name} ${t.rate}%${t.number ? ` · ${t.number}` : ""}`, t.amount])] : [];
  if (y + (inv.taxes?.length ? taxLines.length * 14 + 10 : 0) > doc.H - 190) { top(); y = 146 + lift; }
  if (inv.taxes?.length) {
    y += 8;
    for (const [label, amount] of taxLines) { y += 14; doc.text(cols.hours, y, label, { font: "sans", size: 9, color: GREY, align: "right" }); doc.text(cols.amount, y, money(amount, inv.currency), { font: "mono", size: 9.5, color: INK, align: "right" }); }
    y += 8;
  }
  doc.line(M, y + 1, R, y + 1, { width: 1.4, color: INK });
  const hours = inv.lines.reduce((a, l) => a + l.hours, 0);
  caps(doc, M, y + 26, `Total due, ${inv.currency}`);
  doc.text(M, y + 40, `${h2(hours)} hours${inv.rate ? ` at ${money(inv.rate, inv.currency)} an hour` : ""}`, { font: "sans", size: 9, color: GREY });
  doc.text(R, y + 38, inv.total == null ? `${h2(hours)} h` : money(inv.total, inv.currency), { font: "serif", size: 30, color: INK, align: "right" });
  if (inv.notes) doc.paragraph(M, y + 70, inv.notes, { font: "sans", size: 8.5, color: GREY, width: R - M, leading: 11 });
  footer(doc, `Backed by ${inv.sessions.length} recorded session${inv.sessions.length === 1 ? "" : "s"}${inv.lines.some((l) => l.manual) ? " and work added by hand" : ""}, record ${inv.root.slice(0, 16)}. The records show when work happened and which files it touched; they don't show the work was correct or that all work was recorded.`);
  return doc.toBuffer({ comment });
}

// --- Work report PDF -----------------------------------------------------------------------

export function reportPdf({ client, contractor, period, list, root = rootOf(sessionsOf(list)), comment }) {
  const doc = pdf({ size: "letter" });
  doc.meta({ title: `Work report: ${client}`, author: contractor.name || "", subject: `Work from ${localDate(period.from)} to ${lastDay(period.until)}` });
  const R = doc.W - M;
  const top = () => {
    doc.page();
    caps(doc, M, 62, "Work report");
    doc.text(R, 62, contractor.name || "", { font: "mono", size: 8.5, color: GREY, align: "right" });
    doc.line(M, 74, R, 74, { width: 1.4, color: INK });
  };
  top();
  doc.text(M, 118, client, { font: "serif", size: 30, color: INK });
  doc.text(M, 138, `${nice(localDate(period.from))} to ${nice(lastDay(period.until))}`, { font: "sans", size: 10, color: GREY });
  const t = totals(list);
  const days = new Set(list.map((e) => e.date)).size;
  const bySession = [...list.reduce((m, e) => { const x = m.get(e.session) || { e, hours: 0, dates: [] }; x.hours += e.billable; x.dates.push(e.date); m.set(e.session, x); return m; }, new Map()).values()];
  let y = doc.paragraph(M, 172, `${bySession.length} piece${bySession.length === 1 ? "" : "s"} of work over ${days} day${days === 1 ? "" : "s"}, ${h2(t.billable)} hours.`, { font: "serif", size: 15, width: R - M, leading: 20, color: INK });

  const section = (title) => {
    if (y > doc.H - 160) { top(); y = 110; }
    y += 14;
    doc.line(M, y, R, y, { width: 0.8, color: INK });
    doc.text(M, y + 24, title, { font: "serif", size: 16, color: INK });
    y += 40;
  };
  section("What was done");
  const textW = R - M - 150;
  for (const { e, hours, dates } of bySession) {
    const head = workText(e);
    const rest = (e.summary || "").split("\n").slice(1).join(" ").trim();
    const lines = doc.wrap(head, { font: "sans-bold", size: 10, width: textW });
    const more = rest ? doc.wrap(rest, { font: "sans", size: 9.5, width: textW }) : [];
    const h = lines.length * 13 + more.length * 12 + 24;
    if (y + h > doc.H - 80) { top(); y = 110; }
    const span = dates[0] === dates.at(-1) ? nice(dates[0]) : `${nice(dates[0])} to ${nice(dates.at(-1))}`;
    doc.text(M, y + 2, span.replace(/, \d{4}/g, ""), { font: "mono", size: 8, color: GREY });
    let ly = y + 2;
    for (const l of lines) { doc.text(M + 110, ly, l, { font: "sans-bold", size: 10, color: INK }); ly += 13; }
    for (const l of more) { doc.text(M + 110, ly, l, { font: "sans", size: 9.5, color: INK }); ly += 12; }
    doc.text(M + 110, ly + 1, `${e.files} file${e.files === 1 ? "" : "s"} changed · ${e.agent}`, { font: "mono", size: 7.5, color: GREY });
    doc.text(R, y + 2, `${h2(hours)} h`, { font: "mono", size: 9, color: GREY, align: "right" });
    y = ly + 12;
    doc.line(M + 110, y - 4, R, y - 4, { width: 0.5, color: HAIR });
    y += 6;
  }
  footer(doc, `From coding sessions recorded by Workstamp, record ${root.slice(0, 16)}. Hours are billable hours: recorded active time, rounded to the quarter hour, as reviewed by the contractor.`);
  return doc.toBuffer({ comment });
}
