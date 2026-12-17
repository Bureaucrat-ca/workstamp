// The book: everything an invoice is made from, the same on this computer (free) and on the
// account (Professional). Pure: no storage here, see lib/book-local.mjs and server/book-cloud.mjs.
//
// Glossary
//   entry      One piece of work on one day, for one client: a "task" on the invoice.
//              recorded: made by the plugin from a session (key "<session>|<date>", or
//              "<session>|<date>|<n>" for its n-th task: lib/deliver.mjs); never changed.
//              manual:   added by hand, e.g. a meeting (key "m_<id>"); can be changed or deleted.
//   edit       Your changes on top of a recorded entry: billed hours, description, not billable.
//              The recorded time always stays next to them ("recorded 1h 52m, billed 2h").
//   billable   false: the entry stays in the record and on the timesheet, but is never invoiced.
//   address    { street, unit?, city, region?, postal?, country } (lib/address.mjs), checked as it
//              comes in; one typed before the fields that didn't parse cleanly is kept as typed.
//   settings   Your business: name, address, contact, tax registrations, currency, payment
//              terms, default taxes, invoice notes, locale; and keepChats (Professional, off by
//              default): sync also keeps each session's chat, encrypted like its record.
//   client     Who you bill (its name is its key everywhere; legalName, if set, is the invoice's
//              Bill to name): rate, currency, address, tax id, taxes (if not your default),
//              email and contact (the person, "Attn"), printed on the invoice; the billing cycle
//              (week, 2 weeks, month, or off) and how many days before its end Workstub emails
//              you the documents (sendDaysBefore, 0 to 14). Their own payment terms, invoice
//              notes (e.g. a PO number) and locale (e.g. fr-CA: the documents' language and
//              formatting) override yours. Workstub never writes to a client: documents go to you.
//              Billed per hour (rate), or a fixed fee (feePerYear, set: see feeLines), from
//              feeFrom until feeUntil (dates, both optional). invoiceDescription: the invoice
//              line's words, either way (stored as feeDescription before 2026-12-14: still read).
//              A fixed fee's unpaid time (unpaid: [{ date, hours, note? }], one per date, in date
//              order): hours off, deducted from the fee at hoursPerWeek's rate (see unpaidRate);
//              never work, never on the timesheet's hours. Kept on the client, as a term of its
//              fee: it syncs, scopes and is checked with it, and never reaches an entry's sums.
//   locale     Like en-CA, fr-CA, es-MX or fr: the language of what the client sees (en, fr
//              or es; English for others) and how dates, numbers and money are written.
//   assignment Your choice of who a recorded session is for: a client, or not client work.
//              A session you didn't choose for takes its folder's rule, if you made one
//              ("auto"), else the answer of the computer that recorded it ("computer"), else
//              it is unassigned.
//   computer   Who a computer's work is for: one client, not client work, or several (each
//              session asked). Answered once, at setup.
//   document   A timesheet or invoice made for a client and a date range, from the
//              entries chosen in it (any can be left out of that one document).
//   tax        { name, rate (percent), number? }: applied to the invoice's subtotal, each line
//              rounded to the cent. Standard for VAT, GST/HST, PST/QST and US sales tax.
//   overlaps   The recorded sessions (short ids) that ran at the same time as an entry, on the
//              same day, for any client: two agents at once. The same minutes are billed once
//              per client: time an entry shares with an earlier one of its client is that one's
//              (shared, in hours; withOverlaps). Work added by hand has no times, so it shows none.

import { invoiceOf, invoicedClients, invoicesIn } from "./invoiced.mjs";
import { cents, lineAmount, localDate, periodStart, quarter } from "./deliver.mjs";
import { validLocale } from "./i18n.mjs";
import { checkAddress } from "./address.mjs";

export class Invalid extends Error {}
const fail = (m) => { throw new Invalid(m); };

const DATE = /^\d{4}-\d\d-\d\d$/;
const text = (v, max, what) => {
  if (v == null) return undefined;
  if (typeof v !== "string") fail(`${what} must be text`);
  if (v.length > max) fail(`${what} is too long (at most ${max} characters)`);
  return v.trim();
};
const number = (v, min, max, what) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) fail(`${what} must be a number from ${min} to ${max}`);
  return Math.round(v * 10000) / 10000;
};
const date = (v, what) => { if (typeof v !== "string" || !DATE.test(v) || isNaN(Date.parse(v))) fail(`${what} must be a date like 2026-12-01`); return v; };
// A real calendar day (2026-02-30 is not one).
const realDate = (v, what) => { date(v, what); if (new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) fail(`${what} must be a date like 2026-12-01`); return v; };
export const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const email = (v, what) => { const e = text(v, 200, what); if (!EMAIL.test(e)) fail(`${what} must be an email address like billing@example.com`); return e; };
const locale = (v) => { if (!validLocale(v)) fail("locale must look like en-CA, fr-CA, es-MX or fr"); return v; };
const currency = (v) => { if (v == null) return undefined; if (typeof v !== "string" || !/^[A-Z]{3}$/.test(v)) fail("currency must be a 3-letter code like CAD, USD or EUR"); return v; };
const only = (body, keys, what) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail(`${what} must be an object`);
  const extra = Object.keys(body).filter((k) => !keys.includes(k));
  if (extra.length) fail(`unknown field${extra.length > 1 ? "s" : ""} in ${what}: ${extra.join(", ")}`);
  return body;
};
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export function parseTaxes(v, what = "taxes") {
  if (!Array.isArray(v) || v.length > 5) fail(`${what} must be a list of at most 5 taxes`);
  return v.map((t, i) => { only(t, ["name", "rate", "number"], `${what}[${i}]`); return clean({ name: text(t.name, 40, "tax name") || fail("each tax needs a name"), rate: number(t.rate, 0, 100, "tax rate"), number: text(t.number, 60, "tax number") }); });
}

// --- Settings ----------------------------------------------------------------------------------
export const SETTINGS = ["name", "address", "email", "phone", "taxIds", "currency", "paymentTermsDays", "taxes", "notes", "locale", "keepChats", "hideAmounts"];

// Partial update: fields present are set; null clears one.
export function parseSettings(body) {
  only(body, SETTINGS, "settings");
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (v === null) { out[k === "feeDescription" ? "invoiceDescription" : k] = null; continue; }
    if (k === "name") out.name = text(v, 120, "name");
    else if (k === "address") out.address = checkAddress(v, fail);
    else if (k === "email") out.email = text(v, 200, "email");
    else if (k === "phone") out.phone = text(v, 60, "phone");
    else if (k === "notes") out.notes = text(v, 1000, "notes");
    else if (k === "locale") out.locale = locale(v);
    else if (k === "keepChats") out.keepChats = typeof v === "boolean" ? v : fail("keepChats must be true or false");
    else if (k === "hideAmounts") out.hideAmounts = typeof v === "boolean" ? v : fail("hideAmounts must be true or false");
    else if (k === "currency") out.currency = currency(v);
    else if (k === "paymentTermsDays") out.paymentTermsDays = number(v, 0, 365, "paymentTermsDays");
    else if (k === "taxes") out.taxes = parseTaxes(v);
    else if (k === "taxIds") {
      if (!Array.isArray(v) || v.length > 5) fail("taxIds must be a list of at most 5");
      out.taxIds = v.map((t, i) => { only(t, ["name", "number"], `taxIds[${i}]`); return { name: text(t.name, 40, "tax id name") || fail("each tax id needs a name"), number: text(t.number, 60, "tax id number") || fail("each tax id needs a number") }; });
    }
  }
  return out;
}

export const applyPatch = (base, patch) => {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) if (v === null) delete out[k]; else out[k] = v;
  return out;
};

// --- Clients -----------------------------------------------------------------------------------
export const CYCLES = ["week", "2weeks", "month", "off"];
export const CLIENT = ["email", "legalName", "contact", "rate", "currency", "address", "taxId", "taxes", "cycle", "sendDaysBefore", "paymentTermsDays", "notes", "locale", "feePerYear", "feeFrom", "feeUntil", "invoiceDescription", "hoursPerWeek", "unpaid", "maxHours"];
// The invoice line's words (lib/documents.mjs): the client's, by its new name or its old one.
export const descriptionOf = (c = {}) => c.invoiceDescription ?? c.feeDescription ?? null;
// The billing cycle: the client's own, else (stored before cycles) its invoice schedule, else a month.
export const cycleKind = (c = {}) => c.cycle ?? c.schedule?.invoice ?? "month";

export function parseClient(body) {
  only(body, [...CLIENT, "feeDescription"], "client"); // feeDescription: invoiceDescription's old name
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (v === null) { out[k === "feeDescription" ? "invoiceDescription" : k] = null; continue; }
    if (k === "email") out.email = email(v, "email");
    else if (k === "contact") out.contact = text(v, 120, "contact");
    else if (k === "legalName") out.legalName = text(v, 200, "legalName");
    else if (k === "paymentTermsDays") out.paymentTermsDays = number(v, 0, 365, "paymentTermsDays");
    else if (k === "notes") out.notes = text(v, 1000, "notes");
    else if (k === "locale") out.locale = locale(v);
    else if (k === "rate") out.rate = number(v, 0, 1e6, "rate");
    else if (k === "feePerYear") out.feePerYear = number(v, 0, 1e9, "feePerYear");
    else if (k === "feeFrom" || k === "feeUntil") out[k] = realDate(v, k);
    else if (k === "invoiceDescription" || k === "feeDescription") out.invoiceDescription = text(v, 400, k);
    else if (k === "hoursPerWeek") out.hoursPerWeek = number(v, 1, 80, "hoursPerWeek");
    else if (k === "maxHours") { out.maxHours = number(v, 0, 10000, "maxHours"); if (!(out.maxHours > 0)) fail("maxHours must be more than 0 (null: no limit)"); }
    else if (k === "unpaid") out.unpaid = parseUnpaid(v);
    else if (k === "currency") out.currency = currency(v);
    else if (k === "address") out.address = checkAddress(v, fail);
    else if (k === "taxId") out.taxId = text(v, 60, "taxId");
    else if (k === "taxes") out.taxes = parseTaxes(v);
    else if (k === "cycle") { if (!CYCLES.includes(v)) fail(`cycle must be one of ${CYCLES.join(", ")}`); out.cycle = v; }
    else if (k === "sendDaysBefore") { if (!Number.isInteger(v) || v < 0 || v > 14) fail("sendDaysBefore must be a whole number from 0 to 14"); out.sendDaysBefore = v; }
  }
  return out;
}
// Unpaid time as it comes in: [{ date, hours (more than 0, at most 24), note? }], each date once;
// kept in date order. An empty list clears it (null).
export const UNPAID_MAX = 400;
export function parseUnpaid(v) {
  if (!Array.isArray(v) || v.length > UNPAID_MAX) fail(`unpaid must be a list of at most ${UNPAID_MAX} days`);
  const out = v.map((u, i) => { only(u, ["date", "hours", "note"], `unpaid[${i}]`); return parseUnpaidDay(u); }).sort((a, b) => a.date.localeCompare(b.date));
  const twice = out.find((u, i) => i && out[i - 1].date === u.date);
  if (twice) fail(`unpaid time is one line per date: ${twice.date} is there more than once`);
  return out.length ? out : null;
}
export const parseUnpaidDay = (u) => {
  only(u, ["date", "hours", "note"], "unpaid time");
  if (typeof u.hours !== "number" || !(u.hours > 0)) fail("unpaid hours must be a number from more than 0 to 24");
  const note = text(u.note, 200, "note");
  return clean({ date: realDate(u.date, "unpaid date"), hours: number(u.hours, 0, 24, "unpaid hours"), note: note || undefined });
};
// Unpaid time can only be a fixed fee's, inside its dates (feeFrom to feeUntil). Throws Invalid.
export function checkUnpaid(c) {
  if (!c?.unpaid?.length) return;
  if (!isFixed(c)) fail("unpaid time is only for fixed-fee clients (feePerYear)");
  const out = c.unpaid.find((u) => (c.feeFrom && u.date < c.feeFrom) || (c.feeUntil && u.date > c.feeUntil));
  if (out) fail(`unpaid time on ${out.date} is outside the fee's dates (${c.feeFrom || "…"} to ${c.feeUntil || "…"})`);
}
// Client names reach agents (MCP results) and the recorder's cache: no slashes, quotes, line
// breaks, control or invisible formatting characters (like right-to-left overrides).
const NOT_IN_NAME = /[/\\"`\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
export const clientName = (v) => { if (typeof v !== "string" || !v.trim() || v.length > 80 || NOT_IN_NAME.test(v)) fail("client name must be 1 to 80 characters, without slashes, quotes or line breaks"); return v.trim(); };
// A name as stored is valid as it is (already trimmed).
export const validClientName = (v) => { try { return clientName(v) === v; } catch (e) { if (e instanceof Invalid) return false; throw e; } };

// --- Who the work is for -----------------------------------------------------------------------
// assignments: { "<session>": { client: "<name>" | null (not client work), place?, at } }. Clearing
// a choice keeps { at } without client, so the newest choice wins between computers.
// place: a short hash of the folder the session ran in (lib/sessions.mjs: placeOf). Choices made
// before 2026-12-14 carry it, and a folder where they all agree has that client (a folder rule).
// A folder rule the user makes on purpose is kept under "folder-<place>" (folderRule): it decides
// its folder, whatever the older choices there say; cleared, the folder has no rule.
//
// computers: { "<device id>": { client: "<name>" | null } | { several: true } | {} (cleared), at }:
// who each computer's work is for (lib/keys.mjs: device), answered once at setup.
//
// Resolved, as the API shows it: client "<name>", false (not client work) or null (unassigned);
// clientHow "you" (chosen for the session), "auto" (the folder's rule), "computer" (the answer of
// the computer that recorded it) or null. In that order: the first that has an answer wins.
// Ahead of them all, a session on an invoice is its invoice's client ("you": lib/invoiced.mjs).
const chose = (a) => a != null && "client" in a;
const FOLDER = "folder-";
export const isFolderRule = (key) => key.startsWith(FOLDER);

// The rule for each place: the user's own rule, else the one choice older versions remembered
// there (places with different choices are left out).
export function learned(assignments = {}) {
  const seen = new Map(), rules = new Map();
  for (const [k, a] of Object.entries(assignments)) {
    if (!a?.place) continue;
    if (isFolderRule(k)) { rules.set(a.place, chose(a) ? a.client ?? false : undefined); continue; }
    if (!chose(a)) continue;
    const v = a.client ?? false;
    seen.set(a.place, seen.has(a.place) && seen.get(a.place) !== v ? undefined : v);
  }
  for (const [p, v] of rules) seen.set(p, v);
  return new Map([...seen].filter(([, v]) => v !== undefined));
}

// A session's imported part (lib/import.mjs: <id>.import-N) is the session's.
export const partOf = (id) => String(id).replace(/\.import-\d+$/, "");
export function clientFor(session, place, assignments = {}, known = learned(assignments), computer) {
  const a = assignments[session] ?? assignments[partOf(session)];
  if (chose(a)) return { client: a.client ?? false, clientHow: "you" };
  if (place && known.has(place)) return { client: known.get(place), clientHow: "auto" };
  if (chose(computer)) return { client: computer.client ?? false, clientHow: "computer" };
  return { client: null, clientHow: null };
}

// Entries with who they are for. Manual entries name their client; recorded entries synced by
// older versions carry the client their folder gave them, kept until you choose. Recorded entries
// name the computer that recorded them (device).
export function withClients(list, assignments = {}, computers = {}, documents = []) {
  const known = learned(assignments), invoiced = invoicedClients(documents);
  return list.map((e) => (e.kind !== "manual" && invoiced.has(e.session) ? { ...e, client: invoiced.get(e.session), clientHow: "you" } : e.kind === "manual" || (typeof e.client === "string" && !chose(assignments[e.session]))
    ? { ...e, clientHow: "you" }
    : { ...e, ...clientFor(e.session, e.place, assignments, known, e.device ? computers[e.device] : undefined) }));
}

// A choice as the API takes it: "<name>", false (not client work), or null (forget the choice).
export function parseAssign(v) {
  if (v === null) return undefined;
  if (v === false) return null;
  return clientName(v);
}
export const assign = (assignments, session, place, client, at) => ({ ...assignments, [session]: { ...(client === undefined ? {} : { client }), ...(place ? { place } : {}), at } });
// A folder rule: client "<name>", null (not client work) or undefined (no rule).
export const folderRule = (assignments, place, client, at) => assign(assignments, FOLDER + place, place, client, at);

// A computer's answer as the API takes it: "<name>", false (not client work), "several" (each
// session is asked) or null (no answer).
export function parseComputer(v) {
  if (v === null) return {};
  if (v === false) return { client: null };
  if (v === "several") return { several: true };
  return { client: clientName(v) };
}
export const setComputer = (computers, id, answer, at) => ({ ...computers, [id]: { ...answer, at } });
// What the API shows: "<name>", false, "several" or null.
export const answerOf = (c) => (c?.several ? "several" : chose(c) ? c.client ?? false : null);

// Two computers' choices: per session, the newest wins.
export function mergeAssignments(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!out[k] || Date.parse(v.at) > Date.parse(out[k].at)) out[k] = v;
  return out;
}

// --- Entries -----------------------------------------------------------------------------------
// An edit to a recorded entry. null resets a field to what was recorded.
export function parseEdit(body) {
  only(body, ["hours", "description", "billable"], "edit");
  const out = {};
  if ("hours" in body) out.hours = body.hours === null ? null : number(body.hours, 0, 24, "hours");
  if ("description" in body) out.description = body.description === null ? null : text(body.description, 2000, "description");
  if ("billable" in body) { if (body.billable !== null && typeof body.billable !== "boolean") fail("billable must be true or false"); out.billable = body.billable; }
  return out;
}

// Stored edits: { hours?, description?, billable? }. Old stores kept just a number of hours.
export const editOf = (e) => (e == null ? {} : typeof e === "number" ? { hours: e } : e);
export function mergeEdit(old, patch) {
  const out = { ...editOf(old) };
  for (const [k, v] of Object.entries(patch)) if (v === null || (k === "billable" && v === true)) delete out[k]; else out[k] = v;
  return Object.keys(out).length ? out : null;
}

export function parseManual(body, { partial = false } = {}) {
  only(body, ["client", "date", "hours", "description", "billable"], "entry");
  const out = {};
  if ("client" in body || !partial) out.client = clientName(body.client);
  if ("date" in body || !partial) out.date = date(body.date, "date");
  if ("hours" in body || !partial) out.hours = number(body.hours, 0, 24, "hours");
  if ("description" in body || !partial) out.description = text(body.description ?? "", 2000, "description");
  if ("billable" in body) { if (typeof body.billable !== "boolean") fail("billable must be true or false"); out.billable = body.billable; }
  return out;
}

// What the API and every document see: one entry with your changes applied.
//   recorded: hours the plugin recorded, to 2 decimals (null for manual entries); recordedMs: exactly
//   hours: hours billed (your change, else the recorded time to 2 decimals; billed() then rounds
//          each client's day to the quarter hour)
export function view(e, edit) {
  if (e.kind === "manual") {
    return { key: e.key, kind: "manual", client: e.client, clientHow: "you", date: e.date, start: `${e.date}T00:00:00`, recorded: null, hours: e.hours, description: e.description || "", billable: e.billable !== false, edited: [], overlaps: [] };
  }
  const ed = editOf(edit);
  const recorded = Math.round((e.recorded / 36e5) * 100) / 100;
  return {
    key: e.key, kind: "recorded", client: e.client ?? null, clientHow: e.clientHow ?? null, place: e.place ?? null, date: e.date, start: e.start, end: e.end, session: e.session, short: e.short, agent: e.agent,
    recorded, recordedMs: e.recorded, hours: ed.hours ?? recorded, description: ed.description ?? (e.summary || ""), billable: ed.billable !== false,
    edited: Object.keys(ed).sort(), files: e.files, head: e.head, device: e.device, receipt: e.receipt, ...(e.imported ? { imported: true } : {}),
    ...(e.active ? { active: e.active } : {}),
  };
}

// Entries with the recorded sessions each ran alongside (see overlaps above), from their first
// and last event that day. The same minutes are billed once per client: an entry's time inside an
// earlier entry's span (same client, same day: two agents at once; unassigned work isn't a client's) is that earlier entry's, so its
// hours are what it recorded less that shared time (shared, in hours), unless you set its hours or
// it is on an invoice (invoiced work stays as invoiced). Entries in start order; spans are first
// to last event (worked: their active stretches). A session's own entries (its tasks) never share time: each gap is one task's.
export function withOverlaps(list, documents = []) {
  const recorded = list.filter((e) => e.kind !== "manual" && e.start && e.end);
  const shared = sharedTime(recorded, invoiceOf(documents));
  return list.map((e) => {
    if (e.kind === "manual" || !e.start || !e.end) return { ...e, overlaps: [] };
    const s = shared.get(e.key);
    return { ...e, ...(s ? { hours: hours2(Math.max(0, e.recorded - s / 36e5)), shared: Math.round((s / 36e5) * 100) / 100, sharedMs: s } : {}), overlaps: recorded.filter((o) => o.session !== e.session && o.date === e.date && overlap(worked(o), worked(e)) > 0).map((o) => o.short) };
  });
}

// When an entry was worked: its active stretches (sent since 0.6.18), else first to last event.
const worked = (e) => (Array.isArray(e.active) && e.active.length ? e.active.map(([a, b]) => [Date.parse(a), Date.parse(b)]) : [[Date.parse(e.start), Date.parse(e.end)]]);
const overlap = (xs, ys) => xs.reduce((n, [a, b]) => n + ys.reduce((m, [f, t]) => m + Math.max(0, Math.min(b, t) - Math.max(a, f)), 0), 0);

const hours2 = (h) => Math.round(h * 100) / 100;
// An entry's recorded time in ms: exact (recordedMs), else from its 2-decimal hours.
export const msOf = (e) => (typeof e.recordedMs === "number" ? e.recordedMs : (e.recorded || 0) * 36e5);

// What every reader bills (the API, the Work log, documents, earnings, the status line, MCP and
// scheduled delivery all come through here): the same minutes once per client (withOverlaps), and
// each client's day rounded (roundDays).
// clients: for each client's most hours a cycle (capHours).
export const billed = (list, documents = [], clients = {}) => capHours(roundDays(withOverlaps(list, documents), documents), clients, documents);

// A client's billing cycle's first day, for a date (lib/earnings.mjs: cycleOf).
export const cycleStart = (c, date) => { const s = cycleKind(c); return localDate(periodStart(s === "off" ? "month" : s, new Date(`${date}T12:00:00`), c.opened)); };
// The first day whose work counts toward the caps of the cycles containing `from`.
export const capFrom = (clients = {}, from) => Object.values(clients).filter((c) => c?.maxHours > 0).reduce((a, c) => { const s = cycleStart(c, from); return s < a ? s : a; }, from);

// The owner's rule (2026-12-15): a client's maxHours, the most billable hours a billing cycle.
// Its billable lines in date order: the one that crosses it is cut to what's left, those after it
// bill 0, and what's cut stays recorded, as over (hours). Invoiced work counts as invoiced.
export function capHours(list, clients = {}, documents = []) {
  const capped = (e) => typeof e.client === "string" && clients[e.client]?.maxHours > 0 && e.billable;
  if (!list.some(capped)) return list;
  const onInvoice = invoiceOf(documents), left = new Map(), out = [...list];
  const order = list.map((e, i) => [e, i]).filter(([e]) => capped(e)).sort(([a], [b]) => (a.date + (a.start || "")).localeCompare(b.date + (b.start || "")) || a.key.localeCompare(b.key));
  for (const [e, i] of order) {
    const c = clients[e.client], g = `${e.client}|${cycleStart(c, e.date)}`;
    const room = left.has(g) ? left.get(g) : c.maxHours;
    if (onInvoice(e) || e.hours <= room) { left.set(g, Math.max(0, hours2(room - e.hours))); continue; }
    const { exact, ...rest } = e;
    out[i] = { ...rest, hours: hours2(room), over: hours2(e.hours - room) };
    left.set(g, 0);
  }
  return out;
}

// The owner's rounding (2026-12-14): each entry is billed its exact time to 2 decimals; each
// client's day, its billable entries' hours together, rounds to the nearest quarter hour, and the
// difference goes to that day's largest line nobody set (up to the next quarter hour, if rounding
// down would take that line below 0). So the lines add up to the day. Hours you set, work added by
// hand and invoiced work are never changed: invoiced work keeps the hours its invoice billed
// (documents[].billed; invoices from before kept the quarter hour per entry). Unassigned and
// not-client work is no client's, and is left exact. Run again on a subset (a document leaving
// some entries out), it rounds that subset's days from the exact hours (exact).
export function roundDays(list, documents = []) {
  const onInvoice = invoiceOf(documents);
  const out = list.map((e) => {
    if (e.kind === "manual" || e.over != null) return e; // a line cut at its client's cap stays cut
    const d = onInvoice(e);
    if (d) return { ...e, hours: d.billed?.[e.key] ?? (e.edited?.includes("hours") ? e.hours : quarter(e.recorded * 36e5)) };
    return e.edited?.includes("hours") ? e : { ...e, hours: e.exact ?? e.hours, exact: e.exact ?? e.hours };
  });
  const days = new Map();
  for (const e of out) {
    if (typeof e.client !== "string" || !e.billable) continue;
    const g = `${e.client}|${e.date}`;
    if (!days.has(g)) days.set(g, []);
    days.get(g).push(e);
  }
  for (const day of days.values()) {
    const free = day.filter((e) => "exact" in e && !onInvoice(e)).sort((a, b) => b.exact - a.exact || a.key.localeCompare(b.key));
    if (!free.length) continue;
    // The day rounds from its exact time, so seconds that are 0.00 h on their own line still count.
    const total = day.reduce((a, e) => a + e.hours, 0);
    const exact = day.reduce((a, e) => a + (free.includes(e) && e.kind === "recorded" ? Math.max(0, msOf(e) - (e.sharedMs || 0)) / 36e5 : e.hours), 0);
    let diff = quarter(exact * 36e5) - total;
    if (free[0].hours + diff < 0) diff = Math.ceil(hours2(exact) * 4) / 4 - total;
    free[0].hours = hours2(free[0].hours + diff);
  }
  return out;
}

// { key: ms of its recorded time already covered by earlier entries of its client that day }.
function sharedTime(recorded, onInvoice) {
  const out = new Map(), groups = new Map();
  for (const e of recorded) { if (typeof e.client !== "string") continue; const g = `${e.client}|${e.date}`; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(e); }
  for (const list of groups.values()) {
    list.sort((x, y) => x.start.localeCompare(y.start) || x.key.localeCompare(y.key));
    const covered = []; // merged [from, to] spans so far
    for (const e of list) {
      const mine = worked(e);
      const s = Math.min(overlap(mine, covered), msOf(e));
      if (s > 0 && !e.edited?.includes("hours") && !onInvoice(e)) out.set(e.key, s);
      covered.push(...mine);
      covered.sort((x, y) => x[0] - y[0]);
      for (let i = covered.length - 1; i > 0; i--) if (covered[i][0] <= covered[i - 1][1]) { covered[i - 1][1] = Math.max(covered[i - 1][1], covered[i][1]); covered.splice(i, 1); }
    }
  }
  return out;
}

export const inRange = (list, from, to) => list.filter((e) => e.date >= from && e.date <= to).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));

// --- Money ---------------------------------------------------------------------------------------

// Fixed fee (the owner's rule, 2026-12-14). A client with feePerYear is billed it instead of its
// hours: a month's fee is feePerYear / 12, whatever the month's length. A range of days is billed
// one line per calendar month it touches: the month's fee × the days covered ÷ the days in that
// month (Nov 16 to 30: 15/30), the days covered being the range within feeFrom and feeUntil.
// Rounding, here only: each month's line is rounded once to the cent; the range's fee is the sum
// of its lines; taxes then apply to that subtotal as for any invoice (totals).
// Unpaid time (the owner's rule, 2026-12-15): each unpaid hour is deducted at feePerYear / (52 ×
// hoursPerWeek, 40 by default), the same in every month; one deduction per date, each rounded to
// the cent, under the line whose days hold it. A line's deductions never exceed its amount: the
// latest dates are cut first (clamped). Taxes then apply to what is left.
//   feeLines -> [{ from, to, days, of (days in the month), monthly (unrounded), amount,
//                  unpaid?: [{ date, hours, amount, clamped? }] }]
export const isFixed = (c) => c?.feePerYear != null;
// The rate an hour the client's money is counted at: none for a fixed-fee client.
export const rateOf = (c) => (isFixed(c) ? null : c?.rate || null);
// What an unpaid hour takes off a fixed fee (unrounded): 400000 / (52 × 40) = 192.3077.
export const unpaidRate = (c) => c.feePerYear / (52 * (c.hoursPerWeek ?? 40));
// A fee line's unpaid time, deducted (see above).
function deductions(c, from, to, amount) {
  const days = (c.unpaid || []).filter((u) => u.date >= from && u.date <= to);
  if (!days.length) return {};
  let left = amount;
  return { unpaid: days.map((u) => {
    const full = cents(unpaidRate(c) * u.hours), cut = Math.min(full, left);
    left = cents(left - cut);
    return { date: u.date, hours: u.hours, amount: cut, ...(cut < full ? { clamped: true } : {}) };
  }) };
}
const utcDay = (d) => new Date(`${d}T00:00:00Z`);
const isoUtc = (t) => new Date(t).toISOString().slice(0, 10);
export function feeLines(c, from, to) {
  if (!isFixed(c)) return [];
  const a = c.feeFrom && c.feeFrom > from ? c.feeFrom : from, b = c.feeUntil && c.feeUntil < to ? c.feeUntil : to;
  const monthly = c.feePerYear / 12, out = [];
  for (let start = a; start <= b; ) {
    const d = utcDay(start), y = d.getUTCFullYear(), m = d.getUTCMonth();
    const of = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), last = isoUtc(Date.UTC(y, m, of));
    const end = last < b ? last : b;
    const days = Math.round((utcDay(end) - d) / 864e5) + 1;
    const amount = cents((monthly * days) / of);
    out.push({ from: start, to: end, days, of, monthly, amount, ...deductions(c, start, end, amount) });
    start = isoUtc(Date.UTC(y, m + 1, 1));
  }
  return out;
}
// The fee is owed whether or not work was recorded, and each day is billed once: the fee lines
// for the days of a range that no other invoice of this client covers (documents: those made;
// number: this invoice's own, made again, whose days stay its own). Earnings' unbilled amount
// and every invoice (the API, previews, scheduled delivery) come through here.
export function openFeeLines(c, name, from, to, documents = [], number = null) {
  if (!isFixed(c)) return [];
  const taken = invoicesIn(documents).filter((d) => d.client === name && d.number !== number && d.from && d.to);
  const runs = [];
  for (let d = from; d <= to; d = isoUtc(utcDay(d).getTime() + 864e5)) {
    if (taken.some((x) => x.from <= d && d <= x.to)) continue;
    const prev = isoUtc(utcDay(d).getTime() - 864e5);
    if (runs.length && runs.at(-1)[1] === prev) runs.at(-1)[1] = d; else runs.push([d, d]);
  }
  return runs.flatMap(([a, b]) => feeLines(c, a, b));
}
// What a fee's lines deducted, as an invoice keeps it: { date: hours }.
export const unpaidOf = (lines) => Object.fromEntries(lines.flatMap((l) => (l.unpaid || []).map((u) => [u.date, u.hours])));
// Unpaid time and the invoices it falls on. A day's invoice is the first of the client's (by
// number, lib/invoiced.mjs) whose dates hold it, as openFeeLines leaves a day to the invoice made
// first. An invoice keeps what it deducted (documents[].unpaid: { date: hours }) and never changes
// after: a day whose unpaid time differs from it (added, changed or removed since) is pending
// until the invoice is made again (reissued, or made for the same dates).
//   days: [{ date, hours, note?, amount (at unpaidRate, to the cent), invoice: { id, number } | null,
//          pending }]; pending: the ids of the invoices to make again; dayOn(date): { invoice, pending }.
export function unpaidState(c, name, documents = []) {
  const invoices = isFixed(c) ? invoicesIn(documents).filter((d) => d.client === name && d.from && d.to) : [];
  const on = (date) => invoices.find((d) => d.from <= date && date <= d.to) || null;
  const now = new Map((c.unpaid || []).map((u) => [u.date, u.hours]));
  const differs = (d, date) => (d.unpaid?.[date] ?? null) !== (now.get(date) ?? null);
  const dayOn = (date) => { const d = on(date); return { invoice: d ? { id: d.id, number: d.number } : null, pending: !!d && differs(d, date) }; };
  const days = (c.unpaid || []).map((u) => ({ ...u, amount: cents(unpaidRate(c) * u.hours), ...dayOn(u.date) }));
  const pending = new Set(invoices.filter((d) => [...Object.keys(d.unpaid || {}), ...now.keys()].some((date) => on(date) === d && differs(d, date))).map((d) => d.id));
  return { days, pending, dayOn };
}
// The fee lines' amount, less their unpaid time.
export const sumFee = (lines) => cents(lines.reduce((s, l) => s + l.amount - (l.unpaid || []).reduce((a, u) => a + u.amount, 0), 0));
// The fee for a range, less its unpaid time (null: not a fixed-fee client).
export const feeOf = (c, from, to) => (isFixed(c) ? sumFee(feeLines(c, from, to)) : null);

// lines: [{ hours, rate }]. Each tax applies to the subtotal; each line is rounded to the cent.
// fee: a fixed fee's amount (feeOf), the subtotal instead of the lines' amounts.
export function totals(lines, rate, taxes = [], fee = null) {
  const hours = Math.round(lines.reduce((a, l) => a + l.hours, 0) * 100) / 100;
  if (!rate && fee == null) return { hours, subtotal: null, taxes: [], total: null };
  const subtotal = fee != null ? cents(fee) : cents(lines.reduce((a, l) => a + lineAmount(l.hours, rate), 0));
  const tax = taxes.map((t) => ({ ...t, amount: cents((subtotal * t.rate) / 100) }));
  return { hours, subtotal, taxes: tax, total: cents(subtotal + tax.reduce((a, t) => a + t.amount, 0)) };
}

// Every entry of a client (or all clients, or the unassigned: "none") in a range, with your
// changes applied and the sessions each ran alongside, whoever they were for (withOverlaps).
export async function entriesIn(backend, { from, to, client }) {
  const book = await backend.read();
  // A capped client's cycle counts from its first day (capHours): read from there.
  const wide = capFrom(book.clients, from);
  const raw = await backend.recorded(wide, to);
  const manual = Object.values(book.manual || {}).map((m) => ({ ...m, kind: "manual" }));
  const all = withClients([...raw, ...manual], book.assignments, book.computers, book.documents);
  return billed(inRange(all, wide, to).map((e) => view(e, book.edits?.[e.key])), book.documents, book.clients)
    .filter((e) => e.date >= from && (!client || e.client === (client === "none" ? null : client)));
}
