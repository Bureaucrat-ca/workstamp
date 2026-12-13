// What both the computer (free: workstamp make) and the server (Professional: scheduled
// delivery) do with entries: name periods, track which ones are delivered, make one document,
// and write the email that goes with it. No files, network or clock of its own.
import { sealLine } from "../site/seal.js";
import { DEFAULT_SCHEDULE, DOCS, duePeriods, inPeriod, localDate, periodEnd, periodStart } from "./deliver.mjs";
import { buildInvoice, invoicePdf, reportPdf, timesheetXlsx } from "./documents.mjs";

export const REVIEW_MS = 48 * 3600e3; // the contractor's time to check before the client gets a copy
export const scheduleOf = (c) => ({ ...DEFAULT_SCHEDULE, ...c.schedule });
const safe = (s) => String(s).replace(/[^\w.-]/g, "_");
const nice = (iso) => new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
const lastDay = (until) => localDate(new Date(Date.parse(until) - 1));
export const periodName = ({ from, until }) => `${nice(from)} to ${nice(lastDay(until) + "T12:00")}`;

export class NeedsSetup extends Error {}

// A client's delivery record for one document: { kind, next, periods: [{ from, until, number?,
// emailed?, clientDue?, clientSent? }] }. Starts at the period containing the day the client was
// added; after a schedule change it continues from where the old one stopped.
export function track(ledger, name, c, doc) {
  ledger[name] ??= {};
  const kind = scheduleOf(c)[doc];
  const t = (ledger[name][doc] ??= { periods: [] });
  t.next ??= periodStart(kind === "off" ? "month" : kind, new Date(c.opened || Date.now()), c.opened).toISOString();
  t.kind = kind;
  return t;
}

// Periods that have ended and aren't delivered yet, oldest first: [{ name, doc, period }].
export function due(clients, ledger, now) {
  const out = [];
  for (const [name, c] of Object.entries(clients)) {
    for (const doc of DOCS) {
      const t = track(ledger, name, c, doc);
      for (const period of duePeriods(t.kind, t.next, now, c.opened)) out.push({ name, doc, period });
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
  const key = `${name}|${period.from}`;
  me.numbers ??= {};
  if (!me.numbers[key]) {
    me.seq = (me.seq || 0) + 1;
    me.numbers[key] = `${now.getFullYear()}-${String(me.seq).padStart(4, "0")}`;
  }
  return me.numbers[key];
}

// What Workstamp vouches for in a Professional document: each line's date, session, hours, and
// when Workstamp received that session's record (from its receipt). See site/seal.js.
const receivedAt = (receipt) => { try { return JSON.parse(Buffer.from(receipt.split(".")[0], "base64url").toString()).t; } catch { return null; } };
export function proofOf({ name, doc, period, list, number, now }) {
  return {
    doc, client: name, period: { from: period.from, until: period.until, first: localDate(period.from), last: localDate(Date.parse(period.until) - 1) }, ...(number ? { number } : {}), made: now.toISOString(),
    lines: list.map((e) => ({ date: e.date, session: e.short, minutes: Math.round(e.recorded / 6e4), hours: e.billable, head: e.head, device: e.device, received: e.receipt ? receivedAt(e.receipt) : null })),
  };
}

// One document for one period. all: the client's entries (any period); me: the profile.
// proof: put an unsigned proof line in the file (Professional; the server signs it).
// Returns { files: [[name, Buffer]], invoice?, empty }.
export function makeDoc({ name, c, me, contractor, doc, period, all, adjustments = {}, number, now = new Date(), proof = false }) {
  const list = inPeriod(all, period.from, period.until, adjustments);
  if (!list.length || (doc === "invoice" && !list.some((e) => e.billable > 0))) return { files: [], empty: true };
  const tag = `${safe(name)}-${localDate(period.from)}`;
  const comment = (n) => (proof ? sealLine(proofOf({ name, doc, period, list, number: n, now })) : undefined);
  if (doc === "timesheet") return { files: [[`timesheet-${tag}.xlsx`, timesheetXlsx({ client: name, c, period, list, comment: comment() })]] };
  if (doc === "report") return { files: [[`report-${tag}.pdf`, reportPdf({ client: name, contractor, period, list, comment: comment() })]] };
  if (!me.from) throw new NeedsSetup(`Add your business name first: workstamp setup --from "Your name"`);
  number ??= invoiceNumber(me, name, period, now);
  const invoice = buildInvoice({ client: name, c, period, list, contractor, number, issued: now, currency: c.currency || me.currency || "CAD", dueDays: c.dueDays ?? me.dueDays ?? 15 });
  // The .json lets `workstamp verify` check the invoice against the records; it isn't emailed.
  return { invoice, files: [[`invoice-${number}.pdf`, invoicePdf(invoice, { comment: comment(number) })], [`invoice-${number}.json`, Buffer.from(JSON.stringify(invoice, null, 2))]] };
}

export function letter({ name, c, me, items, forClient }) {
  const lines = forClient
    ? ["Hello,", "", `Attached: ${items.map((i) => `the ${i.doc} for ${periodName(i.period)}`).join(", ")}.`, "", me.from || ""]
    : [`Your Workstamp delivery for ${name}:`, "", ...items.map((i) => `- ${i.doc[0].toUpperCase() + i.doc.slice(1)}, ${periodName(i.period)}`),
      "", "Check the hours, change any with: workstamp hours " + name,
      "Then forward these to your client" + (c.sendToClient && c.email ? `, or let Workstamp send them to ${c.email} in 48 hours.` : ".")];
  lines.push("", "Workstamp · workstamp.dev");
  return lines.join("\n");
}
