// What both the computer (free: workstub make) and the server (Professional: scheduled
// delivery) do with entries: name periods, track which ones are delivered, make one document,
// and write the email that goes with it. No files, network or clock of its own.
import { sealLine } from "../site/seal.js";
import { DEFAULT_SCHEDULE, DOCS, daysOf, duePeriods, localDate, periodEnd, periodStart } from "./deliver.mjs";
import { buildInvoice, invoicePdf, reportPdf, timesheetXlsx } from "./documents.mjs";
import { inRange, view, withClients } from "./book.mjs";
import { formats, localeOf, t } from "./i18n.mjs";

export const REVIEW_MS = 48 * 3600e3; // the contractor's time to check before the client gets a copy
export const scheduleOf = (c) => ({ ...DEFAULT_SCHEDULE, ...c.schedule });
const safe = (s) => String(s).replace(/[^\w.-]/g, "_");
export const periodName = (period, locale = "en-CA") => { const { first, last } = daysOf(period); return t(locale, "range", { from: formats(locale).short(first), to: formats(locale).short(last) }); };

export class NeedsSetup extends Error {}

// A client's delivery record for one document: { kind, next, nextDay, periods: [{ from, until,
// first, last, number?, emailed?, clientDue?, clientSent? }] }. nextDay: the day the next period
// starts, so a change of time zone can't move it (next is that day's midnight where it was set). Starts at the period containing the day the client was
// added; after a schedule change it continues from where the old one stopped.
export function track(ledger, name, c, doc) {
  ledger[name] ??= {};
  const kind = scheduleOf(c)[doc];
  const t = (ledger[name][doc] ??= { periods: [] });
  if (!t.next) { const start = periodStart(kind === "off" ? "month" : kind, new Date(c.opened || Date.now()), c.opened); t.next = start.toISOString(); t.nextDay = localDate(start); }
  t.kind = kind;
  return t;
}

// Periods that have ended and aren't delivered yet, oldest first: [{ name, doc, period }].
export function due(clients, ledger, now) {
  const out = [];
  for (const [name, c] of Object.entries(clients)) {
    for (const doc of DOCS) {
      const t = track(ledger, name, c, doc);
      for (const period of duePeriods(t.kind, t.nextDay ? new Date(`${t.nextDay}T00:00:00`) : t.next, now, c.opened)) out.push({ name, doc, period });
    }
  }
  return out;
}

// A period by name: "current" (so far), "last" (the last one delivered, or the previous one), or
// any date inside it.
export function resolvePeriod(c, doc, spec = "current", now = new Date(), delivered = []) {
  const kind = scheduleOf(c)[doc] === "off" ? "month" : scheduleOf(c)[doc];
  if (spec === "current") return { from: periodStart(kind, now, c.opened).toISOString(), until: now.toISOString(), partial: true };
  if (spec === "last") {
    if (delivered.length) return delivered.at(-1);
    const until = periodStart(kind, now, c.opened);
    return { from: periodStart(kind, new Date(until.getTime() - 1), c.opened).toISOString(), until: until.toISOString() };
  }
  const d = new Date(spec + (String(spec).length === 10 ? "T12:00" : ""));
  if (isNaN(d)) throw new NeedsSetup("--period is current, last, or a date like 2026-12-01");
  const from = periodStart(kind, d, c.opened);
  return delivered.find((p) => p.from === from.toISOString()) || { from: from.toISOString(), until: periodEnd(kind, from).toISOString() };
}

// The next invoice number, kept per client and period so making an invoice again keeps it.
// Changes `me` (the profile) in place; the caller saves it.
export function invoiceNumber(me, name, period, now = new Date()) {
  const key = `${name}|${period.from}|${period.until}`;
  me.numbers ??= {};
  me.numbers[key] ??= me.numbers[`${name}|${period.from}`]; // kept from before ranges could end anywhere
  if (!me.numbers[key]) {
    me.seq = (me.seq || 0) + 1;
    me.numbers[key] = `${now.getFullYear()}-${String(me.seq).padStart(4, "0")}`;
  }
  return me.numbers[key];
}

// The entries of one client in a period, with your changes applied (lib/book.mjs: view).
// raw: recorded entries (any period, any client); edits: { key: edit }; manual: { key: manual
// entry }; assignments: who each session is for.
export function listFor({ raw, edits = {}, manual = {}, assignments = {}, name, period }) {
  const { first: from, last: to } = daysOf(period);
  const all = withClients([...raw, ...Object.values(manual).map((m) => ({ ...m, kind: "manual" }))], assignments).filter((e) => e.client === name);
  return inRange(all, from, to).map((e) => view(e, edits[e.key]));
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
// preview: a watermarked PDF of each document (the timesheet too), without proof or number.
export function makeDoc({ name, c, me, contractor, doc, period, list: views, number, now = new Date(), proof = false, preview = false }) {
  const list = views.map(docEntry);
  if (!list.length || (doc === "invoice" && !list.some((e) => e.billable > 0))) return { files: [], empty: true };
  const tag = `${safe(name)}-${daysOf(period).first}`;
  const locale = localeOf(c, me);
  const comment = (n) => (proof ? sealLine(proofOf({ name, doc, period, list, number: n, now })) : undefined);
  if (preview && doc !== "invoice") return { files: [[`${doc}-preview-${tag}.pdf`, reportPdf({ client: name, contractor, period, list, locale, preview: true, title: doc })]] };
  if (preview) me = { ...me, from: me.from || "Your business" };
  if (doc === "timesheet") return { files: [[`timesheet-${tag}.xlsx`, timesheetXlsx({ client: name, c, period, list, comment: comment(), locale })]] };
  if (doc === "report") return { files: [[`report-${tag}.pdf`, reportPdf({ client: name, contractor, period, list, comment: comment(), locale })]] };
  if (!me.from) throw new NeedsSetup(`Add your business name first, in the settings`);
  number ??= preview ? "PREVIEW" : invoiceNumber(me, name, period, now);
  const invoice = buildInvoice({
    client: name, c, period, list, contractor: { name: me.from, email: me.email, address: me.address, phone: me.phone, taxIds: me.taxIds, ...contractor }, number, issued: now,
    currency: c.currency || me.currency || "CAD", dueDays: c.dueDays ?? me.dueDays ?? 15, taxes: c.taxes ?? me.taxes ?? [], notes: c.notes ?? me.notes, locale,
  });
  // The .json lets `workstub verify` check the invoice against the records; it isn't emailed.
  if (preview) return { invoice, files: [[`invoice-preview-${tag}.pdf`, invoicePdf(invoice, { preview: true })]] };
  return { invoice, files: [[`invoice-${number}.pdf`, invoicePdf(invoice, { comment: comment(number) })], [`invoice-${number}.json`, Buffer.from(JSON.stringify(invoice, null, 2))]] };
}

// The email with documents: to you (in English), or to the client in their language.
// approve: the client's link to approve the documents or ask about them (site/approve.html).
export function letter({ name, c, me, items, forClient, approve }) {
  const locale = localeOf(c, me);
  const lines = forClient
    ? [c.contact ? t(locale, "helloName", { name: c.contact }) : t(locale, "hello"), "",
      t(locale, "attached", { items: formats(locale).list(items.map((i) => t(locale, "docFor", { the: t(locale, `the.${i.doc}`), period: periodName(i.period, locale) }))) }), "",
      ...(approve ? [t(locale, "approveLink", { url: approve }), ""] : []), me.from || ""]
    : [`Your Workstub delivery for ${name}:`, "", ...items.map((i) => `- ${i.doc[0].toUpperCase() + i.doc.slice(1)}, ${periodName(i.period)}`),
      "", "Check the hours, and change any in the app (workstub.dev/app) or by asking your agent.",
      "Then forward these to your client" + (c.sendToClient && c.email ? `, or let Workstub send them to ${c.email} in 48 hours.` : ".")];
  lines.push("", "Workstub · workstub.dev");
  return lines.join("\n");
}

// The subject of the client's copy, in their language.
export function clientSubject({ c, me, items }) {
  const locale = localeOf(c, me);
  return t(locale, "subject", { from: me.from || t(locale, "yourContractor"), docs: items.map((i) => t(locale, `doc.${i.doc}`)).join(", "), period: periodName(items[0].period, locale) });
}
