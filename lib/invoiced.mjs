// Which invoice an entry is on: the one rule earnings (lib/earnings.mjs), documents (lib/api.mjs,
// server/records.mjs), the API's entries and the app's Work log follow. Pure; no dependencies.
//
// An invoice is a document made with a number. It holds the entries it lists (documents[].entries,
// entry keys); one made before documents listed them holds its client's work in its dates. Made
// again (a corrected invoice), it keeps its number, and the latest one with that number counts.
// Only billable work of more than 0 h is ever on an invoice (lib/paperwork.mjs: makeDoc).

// The invoices among documents (oldest first, as stored), one per number: the latest.
export const invoicesIn = (documents = []) => [...new Map(documents.filter((d) => d.number).map((d) => [d.number, d])).values()];

// Who each invoiced session is for: { session: its invoice's client }, from the entries invoices
// list (recorded entries' keys are "<session>|<date>", or "<session>|<date>|<task>"). Client resolution (lib/book.mjs:
// withClients) puts it first, so no folder rule or computer's answer moves invoiced work.
export function invoicedClients(documents = []) {
  const out = new Map();
  for (const d of invoicesIn(documents)) for (const k of d.entries || []) { const i = k.indexOf("|"); if (i > 0) out.set(k.slice(0, i), d.client); }
  return out;
}

// (entry) -> the document of the invoice it is on, or null.
export function invoiceOf(documents = []) {
  const list = invoicesIn(documents);
  const byKey = new Map();
  for (const d of list) for (const k of d.entries || []) byKey.set(k, d);
  const old = list.filter((d) => !d.entries);
  return (e) => (e.billable && e.hours > 0 ? byKey.get(e.key) || old.find((d) => d.client === e.client && e.date >= d.from && e.date <= d.to) || null : null);
}

// Billed recorded work with no description: a check before billing (an invoice waits for it).
export const undescribedLines = (list) => list.filter((e) => e.kind !== "manual" && e.billable && e.hours > 0 && !String(e.description ?? "").trim());
const dayName = (d) => new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
// "2 lines have no description yet (Dec 9, Dec 10)": what an invoice refused, or emailed anyway, says.
export const undescribedText = (lines) => `${lines.length} ${lines.length === 1 ? "line has" : "lines have"} no description yet (${[...new Set(lines.map((e) => e.date))].sort().map(dayName).join(", ")})`;

// What a new invoice (and its timesheet) is made from: the list less work already on
// a different invoice. number: this invoice's, when it was made before (it keeps its own work).
export function leaveOutInvoiced(list, documents, number) {
  const of = invoiceOf(documents);
  const kept = list.filter((e) => { const d = of(e); return !d || d.number === number; });
  return { list: kept, alreadyInvoiced: list.length - kept.length };
}
