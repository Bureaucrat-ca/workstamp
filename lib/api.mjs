// The Workstub API, version 1: the book (lib/book.mjs) over HTTP-shaped calls. The same router
// runs on this computer for the CLI (lib/book-local.mjs) and on the account (server/records.mjs:
// book), so the app, the CLI, the MCP server and the plugin all see one behaviour.
//
//   GET    /v1/settings                         your business details
//   PATCH  /v1/settings        {name?, address?, email?, phone?, taxIds?, currency?,
//                               paymentTermsDays?, taxes?, notes?, locale?, keepChats?, hideAmounts?}
//                              null clears a field. hideAmounts: money shows as •••• in the CLI,
//                              status line and app, and is null in /v1/earnings
//                              keepChats (true/false, off by default): Professional's sync also
//                              keeps each session's chat, encrypted on the computer like its record.
//                              Off stops new uploads; DELETE /v1/chats removes kept ones.
//                              address (here and on clients): {street, unit?, city, region?,
//                              postal?, country} (lib/address.mjs), checked; text is read into
//                              the fields, or kept as typed (read back with legacy: the text)
//   GET    /v1/clients                          [{ name, ...client }]
//   GET    /v1/clients/<name>
//   PUT    /v1/clients/<name>  {email?, legalName?, contact?, rate?, currency?, address?, taxId?, taxes?,
//                               cycle?, sendDaysBefore?, paymentTermsDays?, notes?, locale?,
//                               feePerYear?, feeFrom?, feeUntil?, invoiceDescription?}
//                              creates the client or changes the fields given; null clears one.
//                              email and contact are printed on the invoice (Workstub never
//                              writes to clients). cycle: the billing cycle, "week", "2weeks",
//                              "month" (the default) or "off"; Professional emails you the
//                              cycle's documents on its last day's next day, or sendDaysBefore
//                              (0 to 14) days earlier. paymentTermsDays, notes and locale override
//                              your settings' for this client; locale (like fr-CA) sets the
//                              documents' language (en, fr, es) and formatting.
//                              feePerYear: bill a fixed fee instead of hours (the rate is then
//                              unused): each invoice bills a twelfth of it per month, prorated by
//                              the days it covers (15/30 for Nov 16 to 30), one line per month,
//                              each rounded to the cent; the work is the timesheet's.
//                              feeFrom, feeUntil (YYYY-MM-DD, optional): the days the fee runs.
//                              invoiceDescription: the invoice line's words, per hour or fixed fee
//                              (default "Professional services", in the client's language);
//                              feeDescription, its old name, is accepted.
//                              paymentMethods: [id]: the payment methods (GET /v1/payment) this
//                                client's invoice prints, in this order; [] or null: none (the
//                                default). On the account only.
//                              hoursPerWeek (1 to 80, default 40) and unpaid ([{date, hours,
//                              note?}], one per date, the whole list): a fixed fee's unpaid time,
//                              hours off deducted at feePerYear / (52 × hoursPerWeek) an hour, one
//                              invoice line per date, a month's never more than its fee. Only
//                              inside the fee's dates, for a fixed-fee client. Never work.
//                              maxHours: the most billable hours a billing cycle (null: no limit):
//                              its lines in date order, the one crossing it cut, the rest 0, what
//                              was cut kept as over (lib/book.mjs: capHours).
//   DELETE /v1/clients/<name>                   its entries stay in the record
//   GET    /v1/clients/<name>/unpaid            { client, hoursPerWeek, rate (an unpaid hour), unpaid:
//                                                [{ date, hours, note?, amount, invoice: { id, number }
//                                                | null, pending }] }: pending: its date is on an
//                                                invoice made before it (or since changed): reissue
//                                                that invoice to deduct it
//   POST   /v1/clients/<name>/unpaid {date, hours (more than 0 to 24), note? (up to 200)}
//                                                sets that date's unpaid time (replacing what it had)
//   DELETE /v1/clients/<name>/unpaid/<date>      -> { deleted, invoice, pending }
//   GET    /v1/payment                          how invoices say to pay you: { methods: [{ id, type,
//                                                country, label?, ...fields }], country } (the
//                                                default bank country: your address's). Sensitive
//                                                values come back masked (•••053), always
//   POST   /v1/payment         {type, country?, label?, ...the type's fields}   adds one (lib/payment.mjs)
//   PATCH  /v1/payment/<id>    {label?, ...fields}  changes it; a field left out, or sent back masked
//                                                as it was shown, keeps its value
//   DELETE /v1/payment/<id>                      removes it (and from every client's choice)
//                              Kept encrypted, on the account only (server/payment.mjs; 404 on this
//                              computer). Every change is emailed to the account's owner. Over
//                              HTTP a change needs the site's session signed in within 5 minutes
//                              (else 401 with reauth: true); the MCP server's tools use its sign-in.
//   GET    /v1/entries?from=YYYY-MM-DD&to=YYYY-MM-DD[&client=<name>|none][&status=billable|invoiced|not-billable]
//                              entries with your changes; client=none: the unassigned ones.
//                              invoice: the invoice each is on ({ id, number }, lib/invoiced.mjs)
//                              or null; status: billable (> 0 h, on no invoice), invoiced, or
//                              not-billable (or 0 h). Invoiced work is locked: changing its hours,
//                              description, billable or client (or deleting it) answers 409.
//                              Each has client: "<name>", false (not client work) or null
//                              (unassigned); clientHow: "you" (your choice for the session),
//                              "auto" (its folder's rule), "computer" (the answer of the
//                              computer that recorded it) or null; place: a hash of the
//                              folder it ran in, never the folder; overlaps: the recorded
//                              sessions (short ids) that ran at the same time that day, for any
//                              client; shared: hours of it already billed on an earlier
//                              entry of the same client (the same minutes are billed once).
//   POST   /v1/entries         {client, date, hours, description, billable?}   work added by hand
//   PATCH  /v1/entries/<key>   recorded: {hours?, description?, billable?} (null: back to recorded)
//                                and client?: "<name>" | false (not client work) | null (forget
//                                your choice), for the whole session, every day of it; with
//                                folder: true, also the rule for every session in its folder
//                              manual: any of its fields
//   GET    /v1/computers                        who each computer's work is for: [{ id, client:
//                                                "<name>" | false | "several" | null }]
//   PUT    /v1/computers/<id> {client: "<name>" | false (not client work) | "several" (each
//                               session is asked) | null (no answer)}   a computer's sessions
//                              without a choice of their own (or their folder's) follow it
//   DELETE /v1/entries/<key>   manual entries only; a recorded one is set billable: false instead
//   POST   /v1/documents       {client, from, to, exclude?: [key], make?: ["timesheet",
//                               "invoice"], preview?: true, send?: "me"} ("report": 400, none now)
//                              preview: true: the lines and totals, nothing saved or numbered;
//                                undescribed: the billed lines' keys with no description yet,
//                                a check before billing: an invoice is refused (409) until each
//                                has one (the scheduled one waits up to 3 days, then names them)
//                              preview: "files": also each document's file, nothing saved,
//                                numbered or proven: with Workstub Professional (pro) exactly the
//                                file Make produces (the invoice's number, dates and footer), less
//                                the proof; otherwise a PDF marked PREVIEW on every page (the
//                                timesheet too) with the number the invoice would get. Free. The
//                                number is read, never given: Make gives it.
//                              else: { document, files: [{ name, type, data (base64) }] }
//                              send: "me": also emails them to you (the account's email), with
//                                the total and a few numbers. Never to the client: forwarding is
//                                yours. Only where there is a mail service (the account; 400 on
//                                this computer). Made again for the same client and dates, the
//                                invoice keeps its number: this is how the app resends documents.
//                              endsAfterToday: true when to is after today (the range isn't
//                                over yet): in previews and Make's answer, never refused or kept.
//                              Work on a different invoice is left out of all three documents;
//                                alreadyInvoiced: how many entries (not stored).
//   GET    /v1/earnings[?client=<name>][&period=current|previous]
//                                                today's and this (or the previous) billing cycle's
//                                                work per client and currency (lib/earnings.mjs):
//                                                recorded, billable (and the part added by hand),
//                                                unbilled and invoiced hours and amounts, a status
//                                                per client, billable hours per day. A fixed-fee
//                                                client (billing "fixed") earns its fee by the
//                                                day: unbilled is the fee for the cycle's days so
//                                                far on no invoice. Amounts
//                                                are null for clients without a rate, and for all
//                                                when hideAmounts is on in settings (or hide=1).
//   POST   /v1/documents/<id>/reissue          an invoice made again (some info was wrong): today's
//                                                settings and client details, its number and its
//                                                entries; a new document with reissues: <the id it
//                                                remakes>. Proven like any; never emailed. 409 for
//                                                a document without an invoice.
//   POST   /v1/documents/billed {client, from, to, reference?}   work billed without Workstub:
//                                                its billable work in the range (and a fixed fee's
//                                                days) count as invoiced, like an invoice's, with
//                                                no file and no email -> { document (markedBilled:
//                                                true, reference?, files: []) }; 409 when nothing
//                                                is unbilled there.
//   DELETE /v1/documents/<id>                   unmarks work marked billed; 409 for an invoice.
//   GET    /v1/documents                        what was made: [{ id, client, from, to, ...,
//                                                reissues?, sent?: { to, at }, scheduled?, unpaid?
//                                                (a fixed fee's deductions: { date: hours }),
//                                                pending? (true: its unpaid time changed since:
//                                                reissue it) }], newest first
//   GET    /v1/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD[&client=<name>][&hide=1]
//                                                the numbers about your work (lib/stats.mjs): this
//                                                billing cycle per client (hours, earnings so far,
//                                                projection to its end, average per day, days
//                                                worked, every day), and the range's by month,
//                                                client and weekday. Per currency, never summed.
//   GET    /v1/chats                            the kept chats (keepChats): [{ session, client (a name
//                                                or null), date (the session's first day with
//                                                work, or null), last (its last event's time), bytes }],
//                                                newest first. Every account: kept chats can be
//                                                listed and deleted with or without a plan.
//   DELETE /v1/chats/<session>                  deletes one kept chat now -> { deleted: session }
//   DELETE /v1/chats                            deletes every kept chat now -> { deleted: count }
//                                                A deleted chat is never kept again: computers skip
//                                                it, and only other sessions' chats are sent.
//                                                Only on the account (404 on this computer).
//
// Date ranges (entries, documents): real days between 2000 and 2100, at most 400 days apart.
// Errors: { error } with 400 (bad input), 402 (needs Workstub Professional), 404 (no such thing),
// 409 (not allowed in this state).

import { randomBytes } from "node:crypto";
import { Invalid, answerOf, applyPatch, checkUnpaid, descriptionOf, assign, billed, clientName, entriesIn, isFixed, parseUnpaidDay, rateOf, sumFee, unpaidOf, unpaidRate, unpaidState, folderRule, parseComputer, setComputer, inRange, mergeEdit, parseAssign, parseClient, parseEdit, parseManual, parseSettings, msOf, roundDays, totals, view, withClients } from "./book.mjs";
export { entriesIn };
import { DOCS, NO_REPORT } from "./deliver.mjs";
import { feeDue, invoiceNumber, makeDoc, numberOf } from "./paperwork.mjs";
import { invoiceOf, invoicesIn, leaveOutInvoiced, undescribedLines, undescribedText } from "./invoiced.mjs";
import { cycleOf, earnings, previousCycleOf } from "./earnings.mjs";
import { analytics } from "./stats.mjs";
import { localDate } from "./deliver.mjs";
import { addressOf } from "./address.mjs";

export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
const notFound = (what) => new ApiError(404, `no such ${what}`);

// Work on an invoice (lib/invoiced.mjs) can't change: its hours, description, billable or client.
const lockOn = (documents) => { const of = invoiceOf(documents); return (e) => { const d = e && of(e); if (d) throw new ApiError(409, d.markedBilled ? "This work is marked billed." : `This work is on invoice ${d.number}.`); }; };
// Each entry with the invoice it is on: { id, number } of its document, or null.
const withInvoices = (list, documents) => { const of = invoiceOf(documents); return list.map((e) => { const d = of(e); return { ...e, invoice: d ? (d.markedBilled ? { id: d.id, number: d.reference ?? null, markedBilled: true } : { id: d.id, number: d.number }) : null }; }); };
const onDocuments = (e) => e.billable && e.hours > 0;
// An entry of no time isn't listed: added by hand with 0 h, nothing recorded, or billable with all
// of its time billed by another session (withOverlaps). Not billable ones are, past a client's max
// hours (over), and any whose hours you set.
const zero = (h) => Math.round((h || 0) * 100) === 0;
const hasTime = (e) => (e.kind === "manual" ? !zero(e.hours) : e.edited?.includes("hours") || e.over > 0 || msOf(e) - (e.billable ? e.sharedMs || 0 : 0) > 0);

const STATUS = { billable: (e) => onDocuments(e) && !e.invoice, invoiced: (e) => !!e.invoice, "not-billable": (e) => !onDocuments(e) };
const shiftDay = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// Settings are stored under the names older versions used (from, dueDays); the API uses clear ones.
const STORED = { name: "from", paymentTermsDays: "dueDays" };
// An address is read back as its fields (lib/address.mjs: addressOf; one kept as typed, with legacy).
const withAddress = (o) => (o.address != null ? { ...o, address: addressOf(o.address) } : o);
const toApi = (s) => withAddress(Object.fromEntries(Object.entries(s).filter(([k]) => !["seq", "numbers", "tz"].includes(k)).map(([k, v]) => [Object.keys(STORED).find((a) => STORED[a] === k) || k, v])));
const toStored = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [STORED[k] || k, v]));
// Clients too: their payment terms are stored as dueDays; invoiceDescription was feeDescription
// (read as it, and replaced by it once set or cleared). Fields from before (cc, sendToClient,
// a schedule per document) stay stored but aren't shown; the invoice's schedule was the cycle.
const CLIENT_STORED = { paymentTermsDays: "dueDays" };
// chosen: the payment methods its invoice prints (ids), on the account (undefined on this computer).
const clientOut = (name, c, chosen) => {
  const { opened, dueDays, cc, sendToClient, schedule, feeDescription, ...rest } = c;
  const cycle = rest.cycle ?? schedule?.invoice, invoiceDescription = descriptionOf(c);
  return { name, ...withAddress(rest), ...(cycle ? { cycle } : {}), ...(dueDays != null ? { paymentTermsDays: dueDays } : {}), ...(invoiceDescription != null ? { invoiceDescription } : {}), ...(chosen ? { paymentMethods: chosen } : {}) };
};
// What was made, as listed: approvals (removed in 2026-12) and who was copied aren't shown.
// pending: an invoice whose unpaid time changed since it was made (lib/book.mjs: unpaidState).
const documentOut = ({ approved, ...d }, pending) => ({ ...d, ...(d.sent ? { sent: { to: d.sent.to, at: d.sent.at } } : {}), ...(pending?.has(d.id) ? { pending: true } : {}) });
const clientStored = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [CLIENT_STORED[k] || k, v]));

const DATE = /^\d{4}-\d\d-\d\d$/;
// The longest range one call reads: a year and a month, every day of it real, between 2000 and 2100.
export const MAX_RANGE_DAYS = 400;
const realDay = (d) => { if (!DATE.test(d || "") || d < "2000-01-01" || d > "2100-12-31") return false; const t = new Date(`${d}T00:00:00Z`); return !isNaN(t) && t.toISOString().slice(0, 10) === d; };
export function checkRange(from, to) {
  if (!realDay(from) || !realDay(to) || to < from) throw new Invalid("from and to must be dates like 2026-12-01 between 2000 and 2100, from first");
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > MAX_RANGE_DAYS) throw new Invalid(`a range can be at most ${MAX_RANGE_DAYS} days`);
}
const localMidnight = (d) => new Date(`${d}T00:00:00`);
const nextDay = (d) => { const x = localMidnight(d); x.setDate(x.getDate() + 1); return x; };
export const periodOf = (from, to) => ({ from: localMidnight(from).toISOString(), until: nextDay(to).toISOString(), first: from, last: to });

const types = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pdf: "application/pdf", json: "application/json" };

// send({ client, period, list, invoice, files: [[name, data]] }) -> { to }: emails documents to the
// account's owner; given only where there is a mail service (server/records.mjs: sendDocuments).
// gate(summary): called before documents are made (not for a preview); throws ApiError(402) when
// this account or computer may not make them (Workstub Professional).
// pro(): whether this account has Workstub Professional, for previews: its preview is the document
// as made; without pro, previews are exact where nothing gates making them (this computer).
export function api(backend, { now = () => new Date(), proof = false, seal = null, send = null, gate = null, pro = null } = {}) {
  // Kept chats live only on the account (server/records.mjs: book.chats).
  const chatStore = () => backend.chats || (() => { throw new ApiError(404, "chats are kept only on the account (workstub.dev); this computer has none"); })();
  // So are payment details (server/payment.mjs: book.payment).
  const payments = () => backend.payment || (() => { throw new ApiError(404, "payment details are kept only on the account (workstub.dev); this computer has none"); })();
  const choices = async () => (backend.payment ? await backend.payment.choices() : null);
  // How a client's invoice says to pay: its chosen methods, opened only to make a document's file.
  const paying = async (name, make) => (backend.payment && make.includes("invoice") ? backend.payment.open(name) : []);
  async function settings() { return toApi((await backend.read()).settings || {}); }

  // only: the entry keys it may hold; number: the invoice's own; reissues: the document it makes
  // again (POST /v1/documents/<id>/reissue).
  // mark: work billed without Workstub (POST /v1/documents/billed): kept like an invoice, no file.
  async function documents(body, { only = null, number: fixed = null, reissues = null, mark = null } = {}) {
    const name = clientName(body?.client);
    checkRange(body.from, body.to);
    const make = mark ? ["invoice"] : body.make ?? DOCS;
    if (Array.isArray(make) && make.includes("report")) throw new Invalid(NO_REPORT);
    if (!Array.isArray(make) || !make.length || make.some((d) => !DOCS.includes(d))) throw new Invalid(`make must list any of ${DOCS.join(", ")}`);
    if (body.send !== undefined) {
      if (body.send !== "me") throw new Invalid('send must be "me": documents are emailed to you only; forward them to your client');
      if (body.preview) throw new Invalid("a preview isn't sent");
      if (!send) throw new Invalid("Sending email needs Workstub's server (the account makes and sends documents); there is no mail service on this computer.");
    }
    const exclude = new Set(body.exclude ?? []);
    const book = await backend.read();
    const c = book.clients?.[name];
    if (!c) throw notFound("client");
    const me = book.settings || {};
    // Work on a different invoice is left out; this invoice made again keeps its own.
    const kept = leaveOutInvoiced((await entriesIn(backend, { from: body.from, to: body.to, client: name })).filter((e) => !exclude.has(e.key) && (!only || only.has(e.key))), book.documents || [], fixed ?? numberOf(me, name, periodOf(body.from, body.to)));
    // The days of what goes in, rounded again when some of their work was left out.
    const list = roundDays(kept.list, book.documents || []), alreadyInvoiced = kept.alreadyInvoiced;
    const rate = rateOf(c);
    const billed = list.filter((e) => e.billable && e.hours > 0);
    // A fixed-fee client's subtotal is its fee for these days that no other invoice covers
    // (lib/paperwork.mjs: feeDue); it is owed with or without work.
    const documentsMade = book.documents || [], own = fixed ?? numberOf(me, name, periodOf(body.from, body.to)) ?? null;
    const fee = feeDue({ name, c, period: periodOf(body.from, body.to), documents: documentsMade, number: own });
    const feeOwed = fee != null && sumFee(fee) > 0;
    const sums = totals(billed, rate, c.taxes ?? me.taxes ?? [], fee ? sumFee(fee) : null);
    // A fixed fee's unpaid time deducted here ({ date: hours }), kept so a later change shows as pending.
    const summary = { client: name, from: body.from, to: body.to, currency: c.currency || me.currency || "CAD", entries: billed.map((e) => e.key), excluded: [...exclude], ...sums, ...(fee ? { unpaid: unpaidOf(fee) } : {}) };
    // A check before billing, like the business name: every billed line says what was done.
    const undescribed = undescribedLines(list);
    const contractor = { name: me.from || "", email: me.email, address: me.address, phone: me.phone, taxIds: me.taxIds };
    // A range that ends after today isn't over yet: said, not refused (and not kept).
    const later = body.to > localDate(now()) ? { endsAfterToday: true } : {};
    if (mark) {
      if (!billed.length && !feeOwed) throw new ApiError(409, "nothing unbilled in this range for this client");
      const document = { id: mark.id, made: now().toISOString(), ...summary, billed: Object.fromEntries(billed.map((e) => [e.key, e.hours])), number: fixed, markedBilled: true, ...(mark.reference ? { reference: mark.reference } : {}), files: [] };
      await backend.write({ settings: me, documents: [...(book.documents || []), document].slice(-500) });
      return { document, alreadyInvoiced };
    }
    if (body.preview === "files") {
      // The documents as they will be (Professional) or marked PREVIEW (free): nothing saved,
      // numbered or proven.
      if (!list.length && !feeOwed) throw new ApiError(409, "no work in this range for this client");
      const exact = pro ? await pro() : !gate;
      const payment = await paying(name, make);
      const files = make.flatMap((doc) => makeDoc({ name, c, me, contractor, doc, period: periodOf(body.from, body.to), list, now: now(), proof, preview: !exact, draft: exact, documents: documentsMade, payment }).files);
      return { preview: true, ...summary, ...later, alreadyInvoiced, undescribed: undescribed.map((e) => e.key), files: files.map(([n, data]) => ({ name: n, type: types[n.split(".").pop()], data: Buffer.from(data).toString("base64") })) };
    }
    if (body.preview) return { preview: true, ...summary, ...later, alreadyInvoiced, undescribed: undescribed.map((e) => e.key), lines: list };
    if (!list.length && !feeOwed) throw new ApiError(409, "no work in this range for this client");
    if (gate) await gate({ ...summary, lines: list, make });

    const period = periodOf(body.from, body.to);
    const at = now();
    const files = [], made = [];
    let number, invoice = null;
    const payment = await paying(name, make);
    for (const doc of make) {
      if (doc === "invoice") {
        if (!billed.length && !feeOwed) continue;
        if (!me.from) throw new ApiError(409, 'add your business name first: in the settings (update_settings name)');
        if (undescribed.length) throw new ApiError(409, `${undescribedText(undescribed)}: describe ${undescribed.length === 1 ? "it" : "them"} first (update_entry description)`);
        number = fixed ?? invoiceNumber(me, name, period, at);
      }
      const out = makeDoc({ name, c, me, contractor, doc, period, list, number, now: at, proof, documents: documentsMade, payment });
      if (out.files.length) made.push({ doc, period });
      if (out.invoice) invoice = out.invoice;
      for (const [n, data] of out.files) files.push([n, seal && !n.endsWith(".json") ? Buffer.from(await seal(data)) : data]);
    }
    if (!files.length) throw new ApiError(409, "no billable work in this range for an invoice");
    const id = randomBytes(6).toString("hex");
    let sent;
    if (body.send) sent = { ...(await send({ client: name, period, list, invoice, files })), at: at.toISOString() };
    // billed: each entry's hours as billed here, kept as they are once invoiced (lib/book.mjs: roundDays).
    const document = { id, made: at.toISOString(), ...summary, billed: Object.fromEntries(billed.map((e) => [e.key, e.hours])), number: number || null, files: files.map(([n]) => n), ...(reissues ? { reissues } : {}), ...(sent ? { sent } : {}) };
    await backend.write({ settings: me, documents: [...(book.documents || []), document].slice(-500) });
    return { document, alreadyInvoiced, ...later, files: files.map(([n, data]) => ({ name: n, type: types[n.split(".").pop()], data: Buffer.from(data).toString("base64") })) };
  }

  const routes = [
    ["GET", /^\/v1\/settings$/, () => settings()],
    ["PATCH", /^\/v1\/settings$/, async (_, body) => {
      const patch = toStored(parseSettings(body));
      const book = await backend.read();
      await backend.write({ settings: applyPatch(book.settings || {}, patch) });
      return settings();
    }],
    ["GET", /^\/v1\/clients$/, async () => { const chosen = await choices(); return { clients: Object.entries((await backend.read()).clients || {}).map(([n, c]) => clientOut(n, c, chosen && (chosen[n] || []))) }; }],
    ["GET", /^\/v1\/clients\/([^/]+)$/, async ([n]) => {
      const c = (await backend.read()).clients?.[n];
      if (!c) throw notFound("client");
      const chosen = await choices();
      return clientOut(n, c, chosen && (chosen[n] || []));
    }],
    ["PUT", /^\/v1\/clients\/([^/]+)$/, async ([n], body) => {
      const name = clientName(n);
      // Which payment methods print on its invoice: kept with them, on the account (choose checks the ids).
      const plain = body && typeof body === "object" && !Array.isArray(body);
      const { paymentMethods, ...fields } = plain ? body : {};
      const patch = clientStored(parseClient(plain ? fields : body));
      if ("invoiceDescription" in patch) patch.feeDescription = null;
      const chosen = paymentMethods !== undefined ? await payments().choose(name, paymentMethods) : backend.payment ? await backend.payment.chosen(name) : undefined;
      const book = await backend.read();
      const old = book.clients?.[name];
      const c = applyPatch(old || { opened: now().toISOString() }, patch);
      if (patch.unpaid) checkUnpaid(c);
      await backend.write({ clients: { ...book.clients, [name]: c } });
      return clientOut(name, c, chosen);
    }],
    ["DELETE", /^\/v1\/clients\/([^/]+)$/, async ([n]) => {
      const book = await backend.read();
      if (!book.clients?.[n]) throw notFound("client");
      const { [n]: _, ...rest } = book.clients;
      await backend.write({ clients: rest });
      if (backend.payment && (await backend.payment.chosen(n)).length) await backend.payment.choose(n, null);
      return { deleted: n };
    }],
    // A fixed fee's unpaid time: one per date, on the client (lib/book.mjs: parseUnpaid).
    ["GET", /^\/v1\/clients\/([^/]+)\/unpaid$/, async ([n]) => {
      const book = await backend.read(), c = book.clients?.[n];
      if (!c) throw notFound("client");
      return { client: n, hoursPerWeek: c.hoursPerWeek ?? 40, rate: isFixed(c) ? Math.round(unpaidRate(c) * 100) / 100 : null, unpaid: unpaidState(c, n, book.documents || []).days };
    }],
    ["POST", /^\/v1\/clients\/([^/]+)\/unpaid$/, async ([n], body) => {
      const day = parseUnpaidDay(body);
      const book = await backend.read(), old = book.clients?.[n];
      if (!old) throw notFound("client");
      const c = { ...old, unpaid: [...(old.unpaid || []).filter((u) => u.date !== day.date), day].sort((a, b) => a.date.localeCompare(b.date)) };
      checkUnpaid(c);
      await backend.write({ clients: { ...book.clients, [n]: c } });
      return unpaidState(c, n, book.documents || []).days.find((u) => u.date === day.date);
    }],
    ["DELETE", /^\/v1\/clients\/([^/]+)\/unpaid\/([^/]+)$/, async ([n, date]) => {
      const book = await backend.read(), old = book.clients?.[n];
      if (!old) throw notFound("client");
      if (!(old.unpaid || []).some((u) => u.date === date)) throw notFound("unpaid time on that date");
      const { unpaid, ...rest } = old, left = unpaid.filter((u) => u.date !== date);
      const c = left.length ? { ...rest, unpaid: left } : rest;
      await backend.write({ clients: { ...book.clients, [n]: c } });
      return { deleted: date, ...unpaidState(c, n, book.documents || []).dayOn(date) };
    }],
    ["GET", /^\/v1\/payment$/, () => payments().list()],
    ["POST", /^\/v1\/payment$/, (_, body) => payments().add(body)],
    ["PATCH", /^\/v1\/payment\/([^/]+)$/, ([id], body) => payments().change(id, body)],
    ["DELETE", /^\/v1\/payment\/([^/]+)$/, ([id]) => payments().remove(id)],
    ["GET", /^\/v1\/entries$/, async (_, __, q) => {
      checkRange(q.from, q.to);
      if (q.status !== undefined && !STATUS[q.status]) throw new Invalid(`status must be ${Object.keys(STATUS).join(", ")}`);
      const list = withInvoices(await entriesIn(backend, { from: q.from, to: q.to, client: q.client }), (await backend.read()).documents || []).filter(hasTime);
      return { entries: q.status ? list.filter(STATUS[q.status]) : list };
    }],
    ["POST", /^\/v1\/entries$/, async (_, body) => {
      const m = parseManual(body);
      const book = await backend.read();
      if (!book.clients?.[m.client]) throw notFound("client");
      const entry = { key: `m_${randomBytes(6).toString("hex")}`, ...m, added: now().toISOString() };
      await backend.write({ manual: { ...book.manual, [entry.key]: entry } });
      return view({ ...entry, kind: "manual" });
    }],
    ["PATCH", /^\/v1\/entries\/([^/]+)$/, async ([key], body) => {
      const book = await backend.read();
      if (key.startsWith("m_")) {
        const old = book.manual?.[key];
        if (!old) throw notFound("entry");
        lockOn(book.documents)(view({ ...old, kind: "manual" }));
        const m = { ...old, ...parseManual(body, { partial: true }) };
        if (!book.clients?.[m.client]) throw notFound("client");
        await backend.write({ manual: { ...book.manual, [key]: m } });
        return view({ ...m, kind: "manual" });
      }
      const { client, folder, ...rest } = body;
      if (folder !== undefined && (folder !== true || !("client" in body))) throw new Invalid("folder: true goes with client");
      const edit = parseEdit(rest);
      const choice = "client" in body ? parseAssign(client) : undefined;
      if (choice && !book.clients?.[choice]) throw notFound("client");
      const date = key.split("|")[1];
      const day = DATE.test(date || "") ? await backend.recorded(date, date) : [];
      const found = day.find((e) => e.key === key);
      if (!found) throw notFound("entry");
      // Invoiced work stays as invoiced; a session goes to another client only with none of it on one.
      const locked = lockOn(book.documents);
      if ("client" in body) (await entriesIn(backend, { from: shiftDay(date, -31), to: shiftDay(date, 31) })).filter((e) => e.session === found.session).forEach(locked);
      else if (Object.keys(edit).length) locked((await entriesIn(backend, { from: date, to: date })).find((e) => e.key === key));
      const next = mergeEdit(book.edits?.[key], edit);
      const edits = { ...book.edits };
      if (next) edits[key] = next; else delete edits[key];
      if (folder && !found.place) throw new ApiError(409, "this session has no folder");
      let assignments = "client" in body ? assign(book.assignments || {}, found.session, undefined, choice, now().toISOString()) : book.assignments;
      if (folder) assignments = folderRule(assignments, found.place, choice, now().toISOString());
      await backend.write({ edits, ...(assignments !== book.assignments ? { assignments } : {}) });
      return (await entriesIn(backend, { from: date, to: date })).find((e) => e.key === key);
    }],
    ["GET", /^\/v1\/computers$/, async () => ({ computers: Object.entries((await backend.read()).computers || {}).map(([id, c]) => ({ id, client: answerOf(c) })) })],
    ["PUT", /^\/v1\/computers\/([^/]+)$/, async ([id], body) => {
      if (!/^[\w-]{8,64}$/.test(id)) throw new Invalid("not a computer's id");
      if (!("client" in body)) throw new Invalid('client is "<name>", false, "several" or null');
      const answer = parseComputer(body.client);
      const book = await backend.read();
      if (answer.client && !book.clients?.[answer.client]) throw notFound("client");
      await backend.write({ computers: setComputer(book.computers || {}, id, answer, now().toISOString()) });
      return { id, client: answerOf(answer) };
    }],
    ["DELETE", /^\/v1\/entries\/([^/]+)$/, async ([key]) => {
      if (!key.startsWith("m_")) throw new ApiError(409, "recorded work can't be deleted; set billable: false to keep it off invoices");
      const book = await backend.read();
      if (!book.manual?.[key]) throw notFound("entry");
      lockOn(book.documents)(view({ ...book.manual[key], kind: "manual" }));
      const { [key]: _, ...rest } = book.manual;
      await backend.write({ manual: rest });
      return { deleted: key };
    }],
    ["GET", /^\/v1\/earnings$/, async (_, __, q) => {
      const at = now(), book = await backend.read();
      const clients = Object.fromEntries(Object.entries(book.clients || {}).filter(([n]) => !q.client || n === q.client));
      if (q.client && !Object.keys(clients).length) throw notFound("client");
      const period = q.period ?? "current";
      if (!["current", "previous"].includes(period)) throw new Invalid('period must be "current" or "previous"');
      const today = localDate(at);
      const from = Object.values(clients).map((c) => (period === "previous" ? previousCycleOf : cycleOf)(c, at).from).sort()[0] || today;
      const entries = await entriesIn(backend, { from, to: today });
      return earnings({ entries, clients, settings: book.settings || {}, documents: book.documents || [], now: at, period, hide: !!book.settings?.hideAmounts || q.hide === "1" });
    }],
    ["GET", /^\/v1\/chats$/, async () => ({ chats: await chatStore().list() })],
    ["DELETE", /^\/v1\/chats$/, async () => chatStore().removeAll()],
    ["DELETE", /^\/v1\/chats\/([^/]+)$/, async ([session]) => chatStore().remove(session)],
    ["POST", /^\/v1\/documents$/, (_, body) => documents(body)],
    // Work billed without Workstub: its own number (never the invoices' sequence), no file, no email.
    ["POST", /^\/v1\/documents\/billed$/, (_, body) => {
      const reference = body?.reference == null || body.reference === "" ? null : String(body.reference).trim();
      if (reference && reference.length > 60) throw new Invalid("reference: at most 60 characters");
      const id = randomBytes(6).toString("hex");
      return documents(body, { number: `billed-${id}`, mark: { id, reference } });
    }],
    // Only work marked billed is unmarked: an invoice made stays.
    ["DELETE", /^\/v1\/documents\/([^/]+)$/, async ([id]) => {
      const book = await backend.read(), made = book.documents || [];
      const d = made.find((x) => x.id === id);
      if (!d) throw notFound("document");
      if (!d.markedBilled) throw new ApiError(409, "An invoice made can't be deleted; reissue it to correct it.");
      await backend.write({ settings: book.settings || {}, documents: made.filter((x) => x.id !== id) });
      return { deleted: id };
    }],
    // Reissue: the invoice made again with today's settings and client details, its number and its
    // entries (those of its latest issue), as a new document naming the one it reissues. Not emailed.
    ["POST", /^\/v1\/documents\/([^/]+)\/reissue$/, async ([id]) => {
      const made = (await backend.read()).documents || [];
      const d = made.find((x) => x.id === id);
      if (!d) throw notFound("document");
      if (!d.number) throw new ApiError(409, "Only an invoice can be reissued.");
      const latest = invoicesIn(made).find((x) => x.number === d.number);
      return documents({ client: latest.client, from: latest.from, to: latest.to, make: ["invoice"] }, { only: latest.entries ? new Set(latest.entries) : null, number: d.number, reissues: latest.id });
    }],
    ["GET", /^\/v1\/documents$/, async () => {
      const book = await backend.read(), made = book.documents || [];
      const pending = new Set(Object.entries(book.clients || {}).flatMap(([n, c]) => [...unpaidState(c, n, made).pending]));
      return { documents: made.slice().reverse().map((d) => documentOut(d, pending)) };
    }],
    ["GET", /^\/v1\/analytics$/, async (_, __, q) => {
      checkRange(q.from, q.to);
      const at = now(), book = await backend.read();
      const clients = book.clients || {};
      if (q.client && !clients[q.client]) throw notFound("client");
      const today = localDate(at);
      const cycleFrom = Object.entries(clients).filter(([n]) => !q.client || n === q.client).map(([, c]) => cycleOf(c, at).from).sort()[0] || today;
      // The range, and every client's cycle so far: at most two reads of up to 400 days each.
      const [inRange, inCycle] = await Promise.all([entriesIn(backend, { from: q.from, to: q.to }), entriesIn(backend, { from: cycleFrom < today ? cycleFrom : today, to: today })]);
      const entries = [...new Map([...inRange, ...inCycle].map((e) => [e.key, e])).values()];
      return analytics({ entries, clients, settings: book.settings || {}, from: q.from, to: q.to, now: at, client: q.client, hide: !!book.settings?.hideAmounts || q.hide === "1" });
    }],
  ];

  // Returns { status, body }. Never throws for bad input.
  return async function handle(method, path, query = {}, body = {}) {
    try {
      for (const [m, re, fn] of routes) {
        const match = re.exec(path);
        if (match && m === method) return { status: 200, body: await fn(match.slice(1).map(decodeURIComponent), body ?? {}, query) };
      }
      return { status: 404, body: { error: "no such endpoint" } };
    } catch (e) {
      if (e instanceof Invalid) return { status: 400, body: { error: e.message } };
      if (e instanceof ApiError) return { status: e.status, body: { error: e.message } };
      if (e instanceof URIError) return { status: 400, body: { error: "the path has a malformed % escape" } };
      throw e;
    }
  };
}
