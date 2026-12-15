// What the server makes from entries (the API's documents and Professional's scheduled
// delivery): name periods, track which ones are delivered, make one document, and write the
// email that brings them to you. No files, network or clock of its own.
import { sealLine } from "../site/seal.js";
import { DOCS, MONTH_NAMES, NO_REPORT, daysOf, deliveries, localDate, periodStart, rangeName } from "./deliver.mjs";
import { buildInvoice, invoicePdf, timesheetPreviewPdf, timesheetXlsx } from "./documents.mjs";
import { billed, capFrom, cycleKind, inRange, isFixed, openFeeLines, rateOf, sumFee, view, withClients } from "./book.mjs";
import { formats, localeOf, t } from "./i18n.mjs";
import { rowOf, stats } from "./stats.mjs";
import { undescribedText } from "./invoiced.mjs";

const safe = (s) => String(s).replace(/[^\w.-]/g, "_");
export const periodName = (period, locale = "en-CA") => { const { first, last } = daysOf(period); return t(locale, "range", { from: formats(locale).short(first), to: formats(locale).short(last) }); };

export class NeedsSetup extends Error {}

// A client's delivery record: { kind, next, nextDay, periods: [{ from, until, first, last, cycle,
// number?, emailed? }] }, kept where the invoice's schedule was kept before (ledger[name].invoice),
// so an account carries on where it was. nextDay: the day the next period starts, so a change of
// time zone can't move it. Starts at the cycle containing the day the client was added.
export function track(ledger, name, c) {
  ledger[name] ??= {};
  const kind = cycleKind(c);
  const t = (ledger[name].invoice ??= { periods: [] });
  if (!t.next) { const start = periodStart(kind === "off" ? "month" : kind, new Date(c.opened || Date.now()), c.opened); t.next = start.toISOString(); t.nextDay = localDate(start); }
  t.kind = kind;
  return t;
}

// Deliveries due by `now`, oldest first: [{ name, period }] (lib/deliver.mjs: deliveries).
export function due(clients, ledger, now) {
  const out = [];
  for (const [name, c] of Object.entries(clients)) {
    const t = track(ledger, name, c);
    for (const period of deliveries(t.kind, t.nextDay ? new Date(`${t.nextDay}T00:00:00`) : t.next, now, c.opened, c.sendDaysBefore ?? 0)) out.push({ name, period });
  }
  return out;
}

// The next invoice number, kept per client and period so making an invoice again keeps it.
// Changes `me` (the profile) in place; the caller saves it.
// numberOf: the number it already has, if any, without giving one.
export const numberOf = (me, name, period) => me.numbers?.[`${name}|${period.from}|${period.until}`] ?? me.numbers?.[`${name}|${period.from}`]; // kept from before ranges could end anywhere
const counted = (me, now) => `${now.getFullYear()}-${String((me.seq || 0) + 1).padStart(4, "0")}`;
// nextNumber: the number an invoice for these dates gets when made (its own, made before, or the
// next of the counter), read only: what a preview shows.
export const nextNumber = (me, name, period, now = new Date()) => numberOf(me, name, period) ?? counted(me, now);
export function invoiceNumber(me, name, period, now = new Date()) {
  const key = `${name}|${period.from}|${period.until}`;
  me.numbers ??= {};
  me.numbers[key] ??= numberOf(me, name, period);
  if (!me.numbers[key]) {
    me.numbers[key] = counted(me, now);
    me.seq = (me.seq || 0) + 1;
  }
  return me.numbers[key];
}

// The entries of one client in a period, with your changes applied (lib/book.mjs: view).
// raw: recorded entries (any period, any client); edits: { key: edit }; manual: { key: manual
// entry }; assignments: who each session is for; computers: who each computer's work is for;
// documents: the documents made (an invoiced session stays its invoice's client).
// raw: from capFrom(clients, the period's first day) when the client has a cap (capHours).
export function listFor({ raw, edits = {}, manual = {}, assignments = {}, computers = {}, documents = [], clients = {}, name, period }) {
  const { first: from, last: to } = daysOf(period);
  const wide = capFrom(clients, from);
  const all = withClients([...raw, ...Object.values(manual).map((m) => ({ ...m, kind: "manual" }))], assignments, computers, documents).filter((e) => e.client === name);
  return billed(inRange(all, wide, to).map((e) => view(e, edits[e.key])), documents, clients).filter((e) => e.date >= from);
}

// The shape the document builders read: billable hours (0 when not billable), recorded ms.
const docEntry = (v) => ({
  ...v, billable: v.billable ? v.hours : 0, recorded: (v.recorded ?? 0) * 36e5, summary: v.description, work: "",
  short: v.short || "by hand", agent: v.agent || "", files: v.files ?? 0, end: v.end ?? v.start, session: v.session || v.key, head: v.head || "", adjusted: v.edited.length > 0,
});

// What Workstub vouches for in a Professional document: each line's date, session, hours, and
// when Workstub received that session's record (from its receipt). See site/seal.js.
const receivedAt = (receipt) => { try { return JSON.parse(Buffer.from(receipt.split(".")[0], "base64url").toString()).t; } catch { return null; } };
export function proofOf({ name, doc, period, list, number, now }) {
  return {
    doc, client: name, period: { from: period.from, until: period.until, ...daysOf(period) }, ...(number ? { number } : {}), made: now.toISOString(),
    lines: list.map((e) => (e.kind === "manual"
      ? { date: e.date, session: "by hand", minutes: 0, hours: e.billable, manual: true }
      : { date: e.date, session: e.short, minutes: Math.round(e.recorded / 6e4), hours: e.billable, head: e.head, device: e.device, received: e.receipt ? receivedAt(e.receipt) : null })),
  };
}

// One document for one period. list: the entries to put in it (listFor, less any left out).
// me: your settings (stored names: from, dueDays, ...); c: the client (stored names too). The
// documents are in the client's language and locale (lib/i18n.mjs: localeOf). proof: put an unsigned proof line in the
// file (Professional; the server signs it). Returns { files: [[name, Buffer]], invoice?, empty }.
// preview: a watermarked PDF of each document (the timesheet too), without proof, with the number
// the invoice would get. draft: each document exactly as it will be made (a Professional's
// preview): the same file, number and footer, without the proof, nothing kept or counted.
// Only billable work goes in, so the three documents agree line for line: work marked not
// billable, or of 0 h (too short to count, or edited down to nothing), stays in the record and
// the app.
const onDocuments = (views) => views.filter((v) => v.billable && v.hours > 0).map(docEntry);
// The invoice's data (lib/documents.mjs: buildInvoice), in the client's language, currency,
// taxes and terms, or yours.
function invoiceData({ name, c, me, contractor, period, list, number, now, fee }) {
  return buildInvoice({
    client: name, c, period, list, fee, contractor: { name: me.from, email: me.email, address: me.address, phone: me.phone, taxIds: me.taxIds, ...contractor }, number, issued: now,
    currency: c.currency || me.currency || "CAD", dueDays: c.dueDays ?? me.dueDays ?? 15, taxes: c.taxes ?? me.taxes ?? [], notes: c.notes ?? me.notes, locale: localeOf(c, me),
  });
}
// A fixed fee is owed with or without work: its invoice has the fee for the period's days that no
// other invoice covers (documents: those made; number: this invoice's, made before), and no work
// section when there is no work. feeDue -> the fee's lines, or null for a per-hour client.
export function feeDue({ name, c, period, documents = [], number = null }) {
  if (!isFixed(c)) return null;
  const { first, last } = daysOf(period);
  return openFeeLines(c, name, first, last, documents, number);
}
const owes = (fee) => fee != null && sumFee(fee) > 0;

// documents: those made, so a fixed fee's days already invoiced aren't billed again (feeDue).
// payment: the client's chosen payment methods with their values (server/payment.mjs: open),
// printed on the invoice's PDF only: never in the invoice's data (the .json, the API's answer).
export function makeDoc({ name, c, me, contractor, doc, period, list: views, number, now = new Date(), proof = false, preview = false, draft = false, documents = [], payment = [] }) {
  if (!DOCS.includes(doc)) throw new Error(doc === "report" ? NO_REPORT : `${doc}: not a document (${DOCS.join(", ")})`);
  const list = onDocuments(views);
  const fee = doc === "invoice" ? feeDue({ name, c, period, documents, number: number ?? numberOf(me, name, period) ?? null }) : null;
  if (!list.length && !owes(fee)) return { files: [], empty: true };
  const tag = `${safe(name)}-${daysOf(period).first}`;
  const locale = localeOf(c, me);
  const comment = (n) => (proof && !draft ? sealLine(proofOf({ name, doc, period, list, number: n, now })) : undefined);
  const verify = proof; // signed when made: the footer says where to verify it (a draft too: it is how it will look)
  const named = (n) => (draft ? n.replace(/(\.\w+)$/, "-preview$1") : n);
  const currency = c.currency || me.currency || "CAD";
  if (preview && doc === "timesheet") return { files: [[`timesheet-preview-${tag}.pdf`, timesheetPreviewPdf({ client: name, c, period, list, locale, contractor, currency })]] };
  if (preview || draft) me = { ...me, from: me.from || "Your business" };
  if (doc === "timesheet") return { files: [[named(`timesheet-${tag}.xlsx`), timesheetXlsx({ client: name, c, period, list, comment: comment(), verify, locale, contractor, currency })]] };
  if (!me.from) throw new NeedsSetup(`Add your business name first, in the settings`);
  number ??= preview || draft ? nextNumber(me, name, period, now) : invoiceNumber(me, name, period, now);
  const invoice = invoiceData({ name, c, me, contractor, period, list, number, now, fee: fee ?? undefined });
  // The .json lets `workstub verify` check the invoice against the records; it isn't emailed.
  if (preview) return { invoice, files: [[`invoice-preview-${tag}.pdf`, invoicePdf(invoice, { preview: true, payment })]] };
  if (draft) return { invoice, files: [[named(`invoice-${number}.pdf`), invoicePdf(invoice, { verify, payment })]] };
  return { invoice, files: [[`invoice-${number}.pdf`, invoicePdf(invoice, { comment: comment(number), payment })], [`invoice-${number}.json`, Buffer.from(JSON.stringify(invoice, null, 2))]] };
}

// The email that brings documents to you (never to the client: forwarding them is yours): one
// short message, the total first, a few numbers about the work (lib/stats.mjs, the same as the
// app's Analytics), and the link to resend them from the app. English, like the app.
//   list: the entries (views) the documents were made from; invoice: the invoice made, if any;
//   period: { first, last, cycle? }. Returns { subject, text, html }.
const day = (d) => new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
export const cycleName = ({ kind, from, to }) => (kind === "month" ? MONTH_NAMES[Number(from.slice(5, 7)) - 1] : kind === "week" ? `Week of ${day(from)}` : `${day(from)} to ${day(to)}`);
const money = (n, currency) => { try { return new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(n); } catch { return `${n.toFixed(2)} ${currency}`; } };
const num = (n) => String(Math.round(n * 100) / 100);
const plural = (n, one, other = one + "s") => `${num(n)} ${n === 1 ? one : other}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// undescribed: the billed lines with no description yet (lib/invoiced.mjs), named in one line.
export function summaryMail({ name, c, me = {}, period, list, invoice = null, site = "https://workstub.dev", undescribed = [] }) {
  const { first, last } = daysOf(period);
  const currency = invoice?.currency || c.currency || me.currency || "CAD";
  const s = stats(list.map(rowOf), { from: first, to: last, rate: rateOf(c), taxes: c.taxes ?? me.taxes ?? [] });
  const sums = invoice ? { subtotal: invoice.subtotal, taxes: invoice.taxes || [], total: invoice.total } : s.money;
  const total = sums?.total != null ? money(sums.total, currency) : `${s.hours.toFixed(2)} h`;
  const label = period.cycle ? cycleName(period.cycle) : rangeName(first, last);
  const subject = `${name} · ${label} · ${total}`;
  const taxLine = sums?.taxes?.length ? `${money(sums.subtotal, currency)} before taxes · ${sums.taxes.map((x) => `${x.name} ${x.rate}% ${money(x.amount, currency)}`).join(" · ")}` : "";
  const facts = [plural(s.hours, "hour"), plural(s.sessions, "session"), `${plural(s.daysWorked, "day")} worked`, ...(s.longest ? [`biggest day ${day(s.longest.date)} (${num(s.longest.hours)} h)`] : [])].join(" · ");
  const docs = `${invoice ? `invoice ${invoice.number} and ` : ""}timesheet, ${day(first)} to ${day(last)}`;
  const link = `${site}/app?client=${encodeURIComponent(name)}&from=${first}&to=${last}#work`;
  const nodesc = undescribed.length ? `${undescribedText(undescribed)}.` : "";
  const text = [
    `${name} · ${label}`, "",
    `Total: ${total}`, ...(taxLine ? [taxLine] : []), facts, "",
    ...(nodesc ? [nodesc, ""] : []),
    `Attached: ${docs}.`, "",
    `Resend documents: ${link}`, "",
    "Workstub · workstub.dev",
  ].join("\n");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f5f1;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#161616">
<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #dddcd5;border-radius:10px;padding:28px">
<p style="margin:0;font-size:13px;color:#6a6a64;letter-spacing:.04em;text-transform:uppercase">${esc(name)} · ${esc(label)}</p>
<p style="margin:8px 0 2px;font-size:34px;font-weight:600;color:#20583d">${esc(total)}</p>
${taxLine ? `<p style="margin:0;font-size:13px;color:#6a6a64">${esc(taxLine)}</p>` : ""}
<p style="margin:16px 0 0;font-size:15px">${esc(facts)}</p>
${nodesc ? `<p style="margin:16px 0 0;font-size:15px;color:#9a3412">${esc(nodesc)}</p>` : ""}
<p style="margin:16px 0 0;font-size:14px;color:#6a6a64">Attached: ${esc(docs)}.</p>
<p style="margin:24px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#20583d;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">Resend documents</a></p>
</div><p style="text-align:center;font-size:12px;color:#6a6a64">Workstub · workstub.dev</p></body></html>`;
  return { subject, text, html };
}
