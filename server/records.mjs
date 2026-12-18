// The account on the server: what computers upload (every account, free or Professional), and
// the paperwork Professional makes from it.
//
// Kept readable, to make documents from (DynamoDB, encrypted at rest):
//   acct#<h>             { email, config: { clients, profile, adjustments, manual, assignments, computers,
//                          updated }, devices: { id: { public, added, keyfp, keyReset: { at, pending } } },
//                          keys: a digest of the devices' key fingerprints (the write guard), ledger,
//                          keyfp, oldKeys: before 2026-12-14 the account's one record key, and the
//                          ones it replaced: the key of every computer registered then (checkKey),
//                          months: months with entries, lapsed: when the plan was first seen ended,
//                          bytes: the encrypted records' and chats' total size (at most STORAGE_CAP),
//                          counted from what each upload replaces in S3 (storedSize) }
//   entries#<h>#<month>  { "<session>|<date>[|<task>]": entry + { device, sig, receipt } }
// No folder paths: an entry's place is a hash of its folder. Who an entry is for comes from the
// assignments (lib/book.mjs: withClients).
//   approval#<h>#<document>  clients' approvals from before approvals were removed (2026-12):
//                          still exported, and deleted with the account or 90 days after a plan
// Kept encrypted with the record key of the computer that sent it, which we never see (S3):
//   records/<h>/<session>        the session's full record
//   records/<h>/heads/<session>  beside it, readable: { count, head, last } of that copy (its
//                                events, chain head, last event's time), so an older copy sent
//                                late never replaces it (saveSession)
//   records/<h>/chats/<session>  the agent's transcript of it, gzipped (only with keepChats on)
// Both are given back only to the account's own sign-ins (getBlob), still encrypted.
// And readable: chatsgone#<h> { sessions }: chats their owner deleted, never kept again.
// Kept encrypted by the application (server/payment.mjs, a KMS key), on the account item but never
// in its config, so no computer is sent any of it:
//   acct#<h>.payment     { keys, methods, clients }: payment methods and which clients print them
// <h> is a hash of the account email.
import { createHash, randomBytes } from "node:crypto";
import { DOCS, daysOf, localDate } from "../lib/deliver.mjs";
import { due, listFor, makeDoc, numberOf, summaryMail } from "../lib/paperwork.mjs";
import { leaveOutInvoiced, undescribedLines } from "../lib/invoiced.mjs";
import { verifyEntry } from "../lib/keys.mjs";
import { CLIENT, CYCLES, Invalid, capFrom, SETTINGS, clientFor, clientName, mergeAssignments, parseClient, parseEdit, parseManual, parseSettings, unpaidOf, withClients } from "../lib/book.mjs";
import { PARTS, mergeHeld } from "../lib/scope.mjs";
import { seal } from "../site/seal.js";
import { rowOf, stats } from "../lib/stats.mjs";
import { paymentBook } from "./payment.mjs";
import { maskedOf } from "../lib/payment.mjs";
import { countryOf } from "../lib/address.mjs";

// A helper's version (x.y.z) and whether a is newer than b, part by part as numbers.
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const newerVersion = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

const sha = (s) => createHash("sha256").update(s).digest("hex");
const acctKey = (email) => `acct#${sha(email)}`;
const SESSION = /^[\w.-]{1,200}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
export const WAIT_DESCRIBED = 3 * 864e5; // how long a cycle's invoice waits for descriptions
export const STORAGE_CAP = 1024 ** 3; // an account's encrypted records, together (abuse protection)
// Accounts that synced before `months` was kept have no list of their entry months: for those,
// every month from before the first sync to next month is looked at.
const FIRST_MONTH = "2025-01";
const MAX_GONE = 5000;
const MAX_DEVICES = 25; // computers' keys one account may register // deleted chats remembered so no computer sends them again

// Settings a computer sends (POST /api/sync/config), checked with the API's own parsers
// (lib/book.mjs), in the names they are stored under. Fields the server never uses are dropped;
// invoice numbers (profile seq, numbers) are only ever counted here, so a computer's are ignored.
// Throws Invalid, naming the field.
const NAME_CHARS = /[\u0000-\u001f\u007f"<>]/;
const ISO = (v) => typeof v === "string" && v.length <= 40 && !isNaN(Date.parse(v));
const pick = (o, keys) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => keys.includes(k)));
function within(what, fn) { try { return fn(); } catch (e) { if (e instanceof Invalid) throw new Invalid(`${what}: ${e.message}`); throw e; } }
// Payment details never leave the account (server/payment.mjs): a computer can't send any.
const PAYMENT = ["payment", "paymentMethods"];
const carriesPayment = (config) => [config, config?.profile, ...Object.values(config?.clients && typeof config.clients === "object" ? config.clients : {})]
  .some((o) => o && typeof o === "object" && PAYMENT.some((k) => k in o));
export function cleanConfig(config) {
  if (carriesPayment(config)) throw new Invalid("payment details are never synced: they stay on the account (workstub.dev)");
  const obj = (v, what) => { if (v != null && (typeof v !== "object" || Array.isArray(v))) throw new Invalid(`${what} must be an object`); return v || {}; };
  const clients = {};
  for (const [name, c] of Object.entries(obj(config.clients, "clients"))) {
    if (NAME_CHARS.test(name)) throw new Invalid(`client name ${JSON.stringify(name.slice(0, 80))} has a character a name can't have`);
    within(`client ${name}`, () => {
      clientName(name);
      const { dueDays, opened, schedule, ...rest } = obj(c, "client");
      // Settings from before billing cycles: the invoice's schedule was the cycle.
      const cycle = rest.cycle ?? (CYCLES.includes(schedule?.invoice) ? schedule.invoice : undefined);
      const parsed = parseClient(pick({ ...rest, ...(cycle ? { cycle } : {}), ...(dueDays != null ? { paymentTermsDays: dueDays } : {}) }, CLIENT));
      const { paymentTermsDays, ...out } = parsed;
      clients[name] = { ...out, ...(paymentTermsDays != null ? { dueDays: paymentTermsDays } : {}), ...(ISO(opened) ? { opened } : {}) };
      for (const [k, v] of Object.entries(clients[name])) if (v === null) delete clients[name][k];
    });
  }
  const { from, dueDays, tz, ...me } = obj(config.profile, "profile");
  const profile = within("settings", () => {
    const p = parseSettings(pick({ ...me, ...(from != null ? { name: from } : {}), ...(dueDays != null ? { paymentTermsDays: dueDays } : {}) }, SETTINGS));
    const { name, paymentTermsDays, ...rest } = p;
    const out = { ...rest, ...(name != null ? { from: name } : {}), ...(paymentTermsDays != null ? { dueDays: paymentTermsDays } : {}) };
    if (tz != null) { try { if (typeof tz !== "string" || tz.length > 64) throw 0; new Intl.DateTimeFormat("en", { timeZone: tz }); out.tz = tz; } catch { throw new Invalid("tz must be a time zone like America/Toronto"); } }
    for (const [k, v] of Object.entries(out)) if (v === null) delete out[k];
    return out;
  });
  const adjustments = {};
  for (const [k, v] of Object.entries(obj(config.adjustments, "adjustments"))) within(`change to ${k}`, () => {
    if (k.length > 300) throw new Invalid("the entry key is too long");
    adjustments[k] = typeof v === "number" ? parseEdit({ hours: v }).hours : parseEdit(pick(v, ["hours", "description", "billable"]));
  });
  const manual = {};
  for (const [k, m] of Object.entries(obj(config.manual, "manual"))) within(`work added by hand ${k}`, () => {
    if (!/^m_[0-9a-f]{6,32}$/.test(k)) throw new Invalid("its key isn't one Workstub makes");
    manual[k] = { key: k, ...parseManual(pick(m, ["client", "date", "hours", "description", "billable"])), ...(ISO(m?.added) ? { added: m.added } : {}) };
  });
  const assignments = {};
  for (const [session, a] of Object.entries(obj(config.assignments, "assignments"))) within(`who session ${session.slice(0, 60)} is for`, () => {
    if (!/^[\w.-]{1,200}$/.test(session) || !ISO(a?.at)) throw new Invalid("not a session's choice");
    if (a.place != null && !/^[0-9a-f]{16}$/.test(a.place)) throw new Invalid("place must be a hash");
    if ("client" in a && a.client !== null && (typeof a.client !== "string" || NAME_CHARS.test(a.client))) throw new Invalid("client must be a name or null");
    assignments[session] = { ...("client" in a ? { client: a.client === null ? null : clientName(a.client) } : {}), ...(a.place ? { place: a.place } : {}), at: a.at };
  });
  // Who each computer's work is for: { "<device id>": { client: name | null } | { several: true } | {}, at }.
  const computers = {};
  for (const [id, c] of Object.entries(obj(config.computers, "computers"))) within(`who computer ${id.slice(0, 64)} is for`, () => {
    if (!/^[\w-]{8,64}$/.test(id) || !ISO(c?.at)) throw new Invalid("not a computer's answer");
    if ("client" in c && c.client !== null && (typeof c.client !== "string" || NAME_CHARS.test(c.client))) throw new Invalid("client must be a name or null");
    if ("several" in c && c.several !== true) throw new Invalid("several must be true");
    computers[id] = { ...(c.several ? { several: true } : "client" in c ? { client: c.client === null ? null : clientName(c.client) } : {}), at: c.at };
  });
  return { clients, profile, adjustments, manual, assignments, computers, updated: config.updated };
}

// Periods are calendar periods in the user's time zone; Node reads TZ on every date operation.
async function inZone(tz, fn) {
  const before = process.env.TZ;
  if (tz) process.env.TZ = tz;
  try { return await fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

// Every month from one date's to another's ("YYYY-MM"), counted as numbers so no year can make it
// loop (lib/api.mjs keeps ranges to 2000-2100 and 400 days).
const months = (from, until) => {
  const out = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const [ey, em] = until.slice(0, 7).split("-").map(Number);
  if (![y, m, ey, em].every(Number.isInteger) || ey - y > 200) return out;
  for (; y < ey || (y === ey && m <= em); m === 12 ? (y++, m = 1) : m++) out.push(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`);
  return out;
};

// A computer added by this request, until the account is saved: what its helper said about itself
// ({ os, version }), for onComputer, never stored.
const ADDED = Symbol("added computer");

// signProof (sign, if not given): receipts anyone may check.
// paymentKeys: the key provider for payment details (server/payment.mjs: localKeys, or
// server/outside.mjs kmsKeys in production), or a function giving one (or a promise of one).
// onComputer(email, { os, version }, computers): a computer the account didn't have was saved.
export function records({ store, blobs, mail, now, sign, signProof = sign, signBytes, stamp, bad, HttpError, site = "https://workstub.dev", paymentKeys = null, onComputer = () => {} }) {
  const account = async (email) => (await store.get(acctKey(email))) || { email, devices: {}, ledger: {} };
  // Every write expects the computers' record keys the account had when read (a digest of their
  // fingerprints, `keys`), so a write that started before workstub key --new can't put an old key back.
  const keysOf = (a) => sha(JSON.stringify(Object.keys(a.devices || {}).sort().map((id) => [id, a.devices[id].keyfp || ""]))).slice(0, 16);
  async function saveAccount(a) {
    const expect = a.keys;
    a.keys = keysOf(a);
    const { expires, [ADDED]: added, ...rest } = a;
    if (!(await store.put(acctKey(a.email), rest, undefined, { field: "keys", expect }))) throw bad("Your account just changed. Run: workstub sync");
    if (added) { delete a[ADDED]; onComputer(a.email, added, Object.keys(a.devices).length); }
  }

  // register: whether this token may add a computer not seen before (a computer's own token, not
  // the site's: app.mjs syncer). An account has at most MAX_DEVICES.
  // keyfp: the record key a computer not seen before starts with (its own, checkKey).
  function checkDevice(a, device, register = true, keyfp) {
    if (!device?.id || !/^[\w-]{8,64}$/.test(device.id) || !/^[\w-]{43}$/.test(device.public || "")) throw bad("This computer's key is missing. Run: workstub sync");
    const known = a.devices[device.id];
    if (known && known.public !== device.public) throw bad("This computer's key doesn't match the one registered for it.");
    if (known) return;
    if (!register) throw new HttpError(403, "Only a signed-in computer can add itself to the account. Sign it in: workstub login");
    if (Object.keys(a.devices).length >= MAX_DEVICES) throw new HttpError(409, `This account has ${MAX_DEVICES} computers already. Write to support@workstub.dev.`);
    a.devices[device.id] = { public: device.public, added: new Date(now()).toISOString(), ...(keyfp ? { keyfp } : {}) };
    a[ADDED] = { os: device.os, version: device.version };
  }

  // Each computer has its own record key; what it uploads must be encrypted with it. A computer
  // registered before keys were per computer has the account's key from then (a.keyfp), unless it
  // was left on one replaced since (oldKeys): that one becomes its own, and resend says its
  // records went with it. Returns { resend } then.
  const FP = /^[0-9a-f]{16}$/;
  const keyOf = (a, id) => a.devices[id]?.keyfp ?? a.keyfp ?? null;
  function checkKey(a, device, keyfp) {
    if (!FP.test(keyfp || "")) throw bad("This computer has no record key yet. Run: workstub sync");
    const d = a.devices[device.id], have = keyOf(a, device.id);
    if (!have) { d.keyfp = keyfp; return {}; }
    if (have === keyfp) return {};
    if (!d.keyfp && a.oldKeys?.includes(keyfp)) { d.keyfp = keyfp; return { resend: true }; }
    throw bad("This computer's record key changed. Enter its recovery code: workstub key --use <code>\nLost it? Start over: workstub key --new");
  }
  // A key of a computer registered with this request, else the checks above.
  const deviceKey = (a, device, keyfp, register) => {
    if (FP.test(keyfp || "")) checkDevice(a, device, register, keyfp); else checkDevice(a, device, register);
    return checkKey(a, device, keyfp);
  };

  // The sessions a computer sent: their entries name it (saveSession).
  async function sessionsOf(email, a, id) {
    const out = new Set();
    for (const m of a.months || entryMonths(a)) for (const e of Object.values((await store.get(`entries#${sha(email)}#${m}`)) || {})) if (e?.device === id && e.session) out.add(e.session);
    return out;
  }

  // A computer's new record key: workstub key --new (a new one, for someone who lost the code) or
  // --use (its own code, after a reinstall). What that computer encrypted with its old key (its
  // sessions' records and chats) can't be read any more, so it is deleted, and the computer's
  // fingerprint becomes the new key's. Other computers' records, the entries, settings and
  // documents stay. The owner is emailed when something was deleted. Safe to repeat: keyReset.pending marks a deletion and
  // email not yet done, and asking again for the key it already has changes nothing.
  // fresh: the person signed in just now (app.mjs); needed to change anything, else `stale` is
  // the answer (403). A computer not seen before just starts with the key (register: app.mjs syncer).
  async function resetKey(email, { device, keyfp }, { fresh = true, stale = "Sign in again first.", register = true } = {}) {
    if (!FP.test(keyfp || "")) throw bad("The new record key's fingerprint is missing.");
    if (!device) throw bad("Update the Workstub plugin, then run: workstub key --new");
    const a = await account(email);
    if (!a.devices[device.id]) { checkDevice(a, device, register, keyfp); await saveAccount(a); return { keyfp, deleted: 0 }; }
    checkDevice(a, device, register);
    const d = a.devices[device.id];
    if (keyOf(a, device.id) === keyfp && !d.keyReset?.pending) { if (!d.keyfp) { d.keyfp = keyfp; await saveAccount(a); } return { keyfp, deleted: 0 }; }
    if (!fresh) throw new HttpError(403, stale, { signIn: true });
    const carried = !!d.keyReset?.pending, at = carried ? d.keyReset.at : new Date(now()).toISOString();
    Object.assign(d, { keyfp, keyReset: { at, pending: true } });
    await saveAccount(a);
    let deleted = 0, freed = 0;
    for (const s of await sessionsOf(email, a, device.id)) for (const key of [`records/${sha(email)}/${s}`, `records/${sha(email)}/heads/${s}`, `records/${sha(email)}/chats/${s}`]) {
      const kept = (await blobs.list(key)).find((b) => b.key === key);
      if (!kept) continue;
      await blobs.remove(key);
      deleted++;
      if (!key.includes("/heads/")) freed += kept.bytes; // heads aren't counted (saveSession)
    }
    a.bytes = Math.max(0, (a.bytes || 0) - freed);
    if (deleted || carried) await mail(email, "Your Workstub record key was replaced", [
      `On ${at.slice(0, 16).replace("T", " ")} UTC, one of your computers started over with a new record key (workstub key --new).`,
      "The encrypted records and chats it had sent with its old key were deleted. Your hours, clients, settings and documents are unchanged.",
      "", "If this wasn't you, sign in at workstub.dev/account and contact support: support@workstub.dev", "", "Workstub · workstub.dev"].join("\n"));
    d.keyReset = { at };
    await saveAccount(a);
    return { keyfp, deleted };
  }

  // The settings every computer shares. The newest copy wins; who each session (and each
  // computer's work) is for is merged per session (and computer), the newest choice winning.
  // held: what a computer that keeps only its own clients (lib/scope.mjs) held after its last sync,
  // { clients: [names], manual: [keys], adjustments: [keys] }. Its copy decides only those; every
  // other client's data stays as the account has it now. Without held (helpers before it), the
  // newest copy replaces them all, as before.
  async function saveConfig(email, { config, device, keyfp, held }, { register = true } = {}) {
    const a = await account(email);
    const { resend } = deviceKey(a, device, keyfp, register);
    if (!config || typeof config !== "object" || Array.isArray(config) || JSON.stringify(config).length > 200_000) throw bad("Settings are missing or too large.");
    // Newest wins, so a time in the future would win over every later change: more than an hour
    // ahead is a wrong clock; less, it counts as now.
    if (config.updated != null && !ISO(config.updated)) throw bad("Settings' time is missing.");
    if (Date.parse(config.updated) > now() + 3600e3) throw bad("This computer's clock is ahead of the real time. Set it right, then run: workstub sync");
    let clean;
    try { clean = cleanConfig(config); } catch (e) { if (e instanceof Invalid) throw bad(`Your settings can't be synced: ${e.message}`); throw e; }
    if (held != null && (typeof held !== "object" || Array.isArray(held) || PARTS.some((p) => held[p] != null && (!Array.isArray(held[p]) || held[p].some((k) => typeof k !== "string"))))) throw bad("Settings' held lists are not lists of names.");
    const updated = new Date(Math.min(Date.parse(config.updated) || now(), now())).toISOString();
    if (!a.config || !(Date.parse(a.config.updated) > Date.parse(updated))) {
      if (a.config) for (const p of PARTS) clean[p] = mergeHeld(a.config[p], clean[p], held?.[p]);
      // Business details are set on the account too (the app, the MCP server): once it has them, a
      // computer's copy (maybe old) changes nothing but the time zone, which is the computer's.
      const { seq, numbers, ...kept } = a.config?.profile || {};
      void seq; void numbers;
      const profile = a.config?.profile ? { ...kept, ...(clean.profile.tz ? { tz: clean.profile.tz } : {}) } : clean.profile;
      a.config = { clients: clean.clients, profile, adjustments: clean.adjustments, manual: clean.manual, assignments: a.config?.assignments, computers: a.config?.computers, updated };
      // Invoice numbers are counted here, so two computers never give out the same one.
      if (a.numbers) Object.assign(a.config.profile, { seq: a.numbers.seq, numbers: a.numbers.numbers });
    }
    a.config.assignments = mergeAssignments(a.config.assignments, clean.assignments);
    a.config.computers = mergeAssignments(a.config.computers, clean.computers);
    await saveAccount(a);
    await store.addToSet("accounts", email);
    return { config: a.config, ...(resend ? { resend } : {}) };
  }

  async function getConfig(email) {
    const a = await account(email);
    // The documents made on the account, without who they went to: earnings counts the
    // invoices on each computer, offline.
    const documents = (a.documents || []).map(({ id, made, client, from, to, number, entries, billed, hours, subtotal, total, currency, markedBilled }) => ({ id, made, client, from, to, number, entries, billed, hours, subtotal, total, currency, ...(markedBilled ? { markedBilled } : {}) }));
    // keyfp null, oldKeys []: helpers from before keys were per computer asked another computer's
    // recovery code when the account named a key not theirs; now each makes its own.
    return { config: a.config || null, keyfp: null, oldKeys: [], documents, deletedChats: await deletedChats(email) };
  }

  // One session: its encrypted record and its readable entries, each signed by the computer.
  // The server stamps what it received: the record's hash and the time.
  async function saveSession(email, { device, keyfp, session, blob, entries }, { register = true } = {}) {
    const a = await account(email);
    deviceKey(a, device, keyfp, register);
    if (!SESSION.test(session?.id || "") || !/^[0-9a-f]{64}$/.test(session?.head || "")) throw bad("The session is missing its id or head.");
    if (typeof blob !== "string" || !/^[A-Za-z0-9+/=]+$/.test(blob) || blob.length > 4_000_000) throw bad("The encrypted record is missing or too large.");
    if (!Array.isArray(entries) || entries.length > 400) throw bad("Too many entries.");
    const pub = a.devices[device.id].public;
    for (const { entry, sig } of entries) {
      if (!entry || entry.session !== session.id || !DATE.test(entry.date || "")) throw bad("An entry doesn't belong to this session.");
      if (entry.place != null && !/^[0-9a-f]{16}$/.test(entry.place)) throw bad("An entry's place must be a hash, not a folder.");
      if (!verifyEntry(entry, String(sig || ""), pub)) throw bad("An entry's signature doesn't match this computer's key.");
    }
    const count = session.count;
    if (count !== undefined && !(Number.isInteger(count) && count >= 0 && count <= 1e9)) throw bad("The session's event count must be a whole number.");
    const last = ISO(session.last) ? session.last : null;
    const data = Buffer.from(blob, "base64");
    const recordKey = `records/${sha(email)}/${session.id}`, headKey = `records/${sha(email)}/heads/${session.id}`;
    const was = await storedSize(recordKey);
    // A late upload of an older copy (a sync that read the record before another one sent more of
    // it) changes nothing: fewer events than what is kept, or as many in another history whose
    // last event isn't later. Said so (older), which the helper takes as done. With nothing kept
    // any more (a new record key deleted it) any copy is taken.
    // A copy from an older helper than the one that sent what is kept is older too, whatever it
    // holds: two versions on one computer (open sessions keep the helper they started with) count
    // hours differently, and the newer count must not be overwritten every minute. The version is
    // kept with the head (v).
    const v = VERSION.test(device.version || "") ? device.version : null;
    if (count !== undefined && was) {
      const kept = JSON.parse((await blobs.get(headKey))?.toString() || "null");
      if (kept?.v && (!v || newerVersion(kept.v, v))) return { older: true, message: "Your account has this session from a newer Workstub. Restart this agent session to use it." };
      if (kept && (count < kept.count || (count === kept.count && session.head !== kept.head && !(last && (!kept.last || Date.parse(last) > Date.parse(kept.last)))))) return { older: true, message: "Your account has a newer copy of this session already." };
    }
    const bytes = Math.max(0, (a.bytes || 0) - was) + data.length;
    if (bytes > STORAGE_CAP) throw new HttpError(413, "Your account holds 1 GB of records, the most an account can. Write to support@workstub.dev.");
    // What is kept is said first: if storing the record then fails, the same copy is taken again.
    if (count !== undefined) await blobs.put(headKey, Buffer.from(JSON.stringify({ count, head: session.head, last, ...(v ? { v } : {}) })));
    const byMonth = new Map();
    const load = async (m) => { if (!byMonth.has(m)) byMonth.set(m, (await store.get(`entries#${sha(email)}#${m}`)) || {}); return byMonth.get(m); };
    const keys = new Set(entries.map(({ entry }) => entry.key));
    const near = new Set(entries.flatMap(({ entry }) => [-1, 0, 1].map((k) => { const d = new Date(entry.date.slice(0, 7) + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + k); return d.toISOString().slice(0, 7); })));
    await blobs.put(recordKey, data);
    a.bytes = bytes;
    const receipt = signProof({ kind: "record", account: sha(email).slice(0, 16), session: session.id, head: session.head, record: sha(data), t: new Date(now()).toISOString() });
    // The session's entries replace the ones it was sent with before: synced again from another
    // time zone, its work can fall on other days, and the old days' entries must not stay billed.
    // A day moves at most one, so the months next to the new ones are enough to look in.
    for (const m of [...near].filter((m) => (a.months || []).includes(m))) {
      const items = await load(m);
      for (const [k, e] of Object.entries(items)) if (e?.session === session.id && !keys.has(k)) delete items[k];
    }
    for (const { entry, sig } of entries) (await load(entry.date.slice(0, 7)))[entry.key] = { ...entry, device: device.id, sig, receipt };
    for (const [m, items] of byMonth) { const { expires, ...rest } = items; await store.put(`entries#${sha(email)}#${m}`, rest); }
    a.months = [...new Set([...(a.months || []), ...byMonth.keys()])].sort();
    await saveAccount(a);
    return { receipt };
  }

  // One session's chat (the agent's transcript), encrypted on the computer like its record. Sent
  // only when the user turned keepChats on; we can't read it.
  // A chat its owner deleted is never kept again: a computer still sending it (another one, or an
  // older helper) is answered as if it were kept, and nothing is stored.
  // The size of what is stored under exactly this key now (0 if nothing): what an upload replaces.
  // S3 says it, so the account's total can't drift from what is really kept, whatever a computer
  // sends (sizes in entries, months, the order of uploads).
  async function storedSize(key) {
    return (await blobs.list(key)).find((b) => b.key === key)?.bytes || 0;
  }
  async function countBytes(email, delta) {
    const a = await account(email);
    a.bytes = Math.max(0, (a.bytes || 0) + delta);
    await saveAccount(a);
  }

  async function saveChat(email, { device, keyfp, session, blob }) {
    const a = await account(email);
    deviceKey(a, device, keyfp, true);
    if (!SESSION.test(session || "")) throw bad("The session is missing its id.");
    if (typeof blob !== "string" || !/^[A-Za-z0-9+/=]+$/.test(blob) || blob.length > 4_000_000) throw bad("The encrypted chat is missing or too large.");
    if ((await deletedChats(email)).includes(session)) return { deleted: session };
    const key = `records/${sha(email)}/chats/${session}`, data = Buffer.from(blob, "base64");
    const bytes = Math.max(0, (a.bytes || 0) - (await storedSize(key))) + data.length;
    if (bytes > STORAGE_CAP) throw new HttpError(413, "Your account holds 1 GB of records, the most an account can. Write to support@workstub.dev.");
    await blobs.put(key, data);
    a.bytes = bytes;
    await saveAccount(a);
    return { kept: session };
  }

  // A session's record or chat as it was sent, still encrypted with the record key: for the
  // owner's computers to read back (workstub session, workstub chat). 404 when there is none.
  async function getBlob(email, kind, session) {
    if (!SESSION.test(session || "")) throw new HttpError(404, "No such session.");
    const data = await blobs.get(`records/${sha(email)}/${kind === "chat" ? "chats/" : ""}${session}`);
    if (!data) throw new HttpError(404, kind === "chat" ? "Your account keeps no chat of this session." : "Your account has no record of this session.");
    return { session, blob: Buffer.from(data).toString("base64") };
  }

  // Chats deleted by their owner, so no computer sends them again: the sessions' ids, newest last.
  const goneKey = (email) => `chatsgone#${sha(email)}`;
  const deletedChats = async (email) => (await store.get(goneKey(email)))?.sessions || [];
  async function markDeleted(email, sessions) {
    if (!sessions.length) return;
    const kept = new Set(sessions);
    await store.put(goneKey(email), { sessions: [...(await deletedChats(email)).filter((s) => !kept.has(s)), ...sessions].slice(-MAX_GONE) });
  }

  // The kept chats: each one's session, who it is for (from its entries and the assignments),
  // the first day it was worked on, and its size. Newest first.
  async function chats(email) {
    const prefix = `records/${sha(email)}/chats/`;
    const stored = await blobs.list(prefix);
    if (!stored.length) return [];
    const a = await account(email);
    const ids = new Set(stored.map((b) => b.key.slice(prefix.length)));
    const found = [];
    for (const m of a.months || entryMonths(a)) {
      const items = (await store.get(`entries#${sha(email)}#${m}`)) || {};
      for (const [k, e] of Object.entries(items)) if (k !== "expires" && ids.has(e?.session)) found.push(e);
    }
    const bySession = new Map();
    for (const e of withClients(found, a.config?.assignments || {}, a.config?.computers || {}, a.documents || [])) {
      const seen = bySession.get(e.session);
      if (!seen || e.date < seen.date) bySession.set(e.session, { date: e.date, client: typeof e.client === "string" ? e.client : null });
    }
    // A session of no time has no entry: its client is the one chosen for it, and its last event's
    // time (from its record's head) says when it was, for the app to show as a day in its own time.
    const assignments = a.config?.assignments || {};
    const lastOf = async (session) => { try { return JSON.parse((await blobs.get(`records/${sha(email)}/heads/${session}`))?.toString() || "null")?.last ?? null; } catch { return null; } };
    const list = await Promise.all(stored.map(async (b) => {
      const session = b.key.slice(prefix.length), seen = bySession.get(session);
      const own = seen ? null : clientFor(session, undefined, assignments).client;
      return { session, client: seen ? seen.client : typeof own === "string" ? own : null, date: seen?.date ?? null, last: await lastOf(session), bytes: b.bytes };
    }));
    return list.sort((x, y) => (y.date || y.last || "").localeCompare(x.date || x.last || "") || x.session.localeCompare(y.session));
  }
  async function deleteChat(email, session) {
    const key = `records/${sha(email)}/chats/${session}`;
    if (!SESSION.test(session || "") || !(await blobs.list(key)).some((b) => b.key === key)) throw new HttpError(404, "No such chat.");
    await markDeleted(email, [session]);
    const size = await storedSize(key);
    await blobs.remove(key);
    await countBytes(email, -size);
    return { deleted: session };
  }
  async function deleteChats(email) {
    const prefix = `records/${sha(email)}/chats/`;
    const stored = await blobs.list(prefix);
    await markDeleted(email, stored.map((b) => b.key.slice(prefix.length)));
    const deleted = await blobs.removeAll(prefix);
    await countBytes(email, -stored.reduce((n, b) => n + b.bytes, 0));
    return { deleted };
  }

  // Every recorded entry in these months, whoever it is for (listFor picks the client's).
  // Only months the account has entries in are read: a wide range costs nothing more.
  async function monthsWithEntries(email, from, until) {
    const a = await store.get(acctKey(email));
    const have = new Set(a?.months || entryMonths(a));
    return months(from, until).filter((m) => have.has(m));
  }
  async function entriesFor(email, from, until) {
    const out = [];
    for (const m of await monthsWithEntries(email, from, until)) {
      const items = (await store.get(`entries#${sha(email)}#${m}`)) || {};
      for (const [k, e] of Object.entries(items)) if (k !== "expires") out.push(e);
    }
    return out;
  }

  const contractorOf = (a) => ({ name: a.config.profile.from || a.email, email: a.config.profile.email || a.email });
  const attach = (files) => files.filter(([n]) => !n.endsWith(".json")).map(([n, data]) => ({ name: n, data: Buffer.from(data).toString("base64") }));

  // Documents by email, to you only (the account's address): Workstub never writes to your
  // clients; forwarding is yours. One short email (lib/paperwork.mjs: summaryMail) with the files.
  async function mailDocuments(a, name, c, { period, list, invoice, files, undescribed = [] }) {
    const m = summaryMail({ name, c, me: a.config.profile, period, list, invoice, site, undescribed });
    await mail(a.email, m.subject, m.text, attach(files), { html: m.html });
    return { to: a.email };
  }
  // The API's send (lib/api.mjs): documents made from the account's book, emailed to you.
  async function sendDocuments(email, { client, period, list, invoice, files }) {
    const a = await account(email);
    return mailDocuments(a, client, a.config.clients[client], { period, list, invoice, files });
  }

  // A period's work for its documents: work on a different invoice is left out; this period's own
  // invoice, made again, keeps its own.
  async function periodList(a, name, period, number) {
    const me = { ...a.config.profile, ...(a.numbers || {}) };
    const { first, last } = daysOf(period);
    const all = await entriesFor(a.email, capFrom(a.config.clients, first), last);
    return leaveOutInvoiced(listFor({ raw: all, edits: a.config.adjustments, manual: a.config.manual, assignments: a.config.assignments, computers: a.config.computers, documents: a.documents || [], clients: a.config.clients, name, period }), a.documents || [], number ?? numberOf(me, name, period)).list;
  }

  async function build(a, name, period, number, list) {
    const c = a.config.clients[name];
    // Invoice numbers are counted on the account (a.numbers), as the API counts them.
    const me = { ...a.config.profile, ...(a.numbers || {}) };
    list ??= await periodList(a, name, period, number);
    const files = [];
    let invoice = null;
    // How to pay, as this client's invoice prints it: opened only now, to make it.
    const paying = (await payment(a.email).chosen(name)).length ? await payment(a.email).open(name) : [];
    for (const doc of DOCS) {
      const out = makeDoc({ name, c, me, contractor: contractorOf(a), doc, period, list, number, now: new Date(now()), proof: true, documents: a.documents || [], payment: paying });
      if (out.invoice) { invoice = out.invoice; number = invoice.number; }
      // Timestamp (independent authority) and sign each document's proof, so anyone can check it at
      // workstub.dev/verify.
      for (const [n, data] of out.files) files.push([n, n.endsWith(".json") ? data : Buffer.from(await seal(data, signBytes, stamp))]);
    }
    a.numbers = { seq: me.seq, numbers: me.numbers };
    return { list, invoice, files };
  }

  // Delivers everything due for one account: per client, each billing cycle's documents in one
  // email to you, on the billing day less the client's sendDaysBefore. Listed with the documents,
  // so the app can show and resend them. Safe to run again: a period is emailed once, and a
  // failed send is tried again next time.
  async function deliver(email, log = () => {}) {
    const a = await account(email);
    if (!a.config) return;
    await inZone(a.config.profile.tz, async () => {
      const at = new Date(now());
      a.ledger ||= {};
      for (const { name, period } of due(a.config.clients, a.ledger, at)) {
        const t = a.ledger[name].invoice;
        t.periods.push({ ...period, dueAt: at.toISOString() });
        t.next = period.until;
        t.nextDay = localDate(period.until);
      }
      await saveAccount(a);
      for (const [name, c] of Object.entries(a.config.clients)) {
        for (const period of (a.ledger[name]?.invoice?.periods || []).filter((p) => !p.emailed)) {
          // A check before billing: work with no description waits for one (the computer's agent
          // writes it), at most WAIT_DESCRIBED; then it goes, the email naming its days.
          const undescribed = undescribedLines(await periodList(a, name, period, period.number));
          if (undescribed.length && period.dueAt && at - Date.parse(period.dueAt) < WAIT_DESCRIBED) continue;
          const { list, invoice, files } = await build(a, name, period, period.number);
          if (!files.length) { period.emailed = "nothing"; await saveAccount(a); continue; }
          period.number ??= invoice?.number;
          const sent = await mailDocuments(a, name, c, { period, list, invoice, files, undescribed });
          period.emailed = at.toISOString();
          const s = stats(list.map(rowOf));
          a.documents = [...(a.documents || []), {
            id: randomBytes(6).toString("hex"), made: at.toISOString(), client: name, from: period.first, to: period.last, currency: invoice?.currency || c.currency || a.config.profile.currency || "CAD",
            entries: list.filter((e) => e.billable && e.hours > 0).map((e) => e.key), billed: Object.fromEntries(list.filter((e) => e.billable && e.hours > 0).map((e) => [e.key, e.hours])), excluded: [], hours: s.hours, subtotal: invoice?.subtotal ?? null, taxes: invoice?.taxes ?? [], total: invoice?.total ?? null,
            number: invoice?.number || null, files: files.map(([n]) => n), sent: { ...sent, at: at.toISOString() }, scheduled: true,
            // A fixed fee's unpaid time it deducted (lib/book.mjs: unpaidState), as the API keeps it.
            ...(invoice?.fee ? { unpaid: unpaidOf(invoice.fee) } : {}),
          }].slice(-500);
          await saveAccount(a);
          log(`${name}: ${period.first} to ${period.last}`);
        }
      }
    });
  }

  async function status(email) {
    const a = await account(email);
    return { config: a.config || null, ledger: a.ledger || {}, devices: Object.keys(a.devices).length };
  }

  // The account's payment methods (server/payment.mjs), kept on the account item outside its config.
  // via: who changes them ("app", "agent"), for the email every change sends the owner.
  const keyProvider = { generate: async (c) => (await keysOrFail()).generate(c), unwrap: async (w, c) => (await keysOrFail()).unwrap(w, c) };
  async function keysOrFail() { const k = await (typeof paymentKeys === "function" ? paymentKeys() : paymentKeys); if (!k) throw new HttpError(503, "Payment details can't be kept right now. Try again later."); return k; }
  const VIA = { app: "from the app at workstub.dev", agent: "through your agent (the MCP server)" };
  function payment(email, via = "app") {
    return paymentBook({
      keys: keyProvider, account: sha(email), now,
      read: async () => (await account(email)).payment,
      write: async (p) => { const a = await account(email); if (p.methods.length) a.payment = p; else delete a.payment; await saveAccount(a); },
      home: async () => countryOf((await account(email)).config?.profile?.address) || "CA",
      // What changed, by kind and masked value, never a value (lib/payment.mjs: summaryOf).
      notify: (lines) => mail(email, "Your payment details changed", [
        `Your payment details on Workstub changed on ${new Date(now()).toISOString().slice(0, 16).replace("T", " ")} UTC, ${VIA[via] || VIA.app}:`, "",
        ...lines, "",
        "They print on the invoices of the clients you chose.", "",
        "If this wasn't you, sign in at https://workstub.dev/account, check Settings, Business, Payment, and write to support@workstub.dev.", "",
        "Workstub · workstub.dev"].join("\n")),
    });
  }

  // The book of one account, for the API (lib/api.mjs). Changes made here count as the newest
  // settings, so each computer takes them on its next sync. via: who is asking ("app", "agent").
  function book(email, { via = "app" } = {}) {
    return {
      chats: { list: () => chats(email), remove: (session) => deleteChat(email, session), removeAll: () => deleteChats(email) },
      payment: payment(email, via),
      async read() {
        const a = await account(email);
        const cfg = a.config || {};
        return { settings: { ...cfg.profile, ...(a.numbers || {}) }, clients: cfg.clients || {}, edits: cfg.adjustments || {}, manual: cfg.manual || {}, assignments: cfg.assignments || {}, computers: cfg.computers || {}, documents: a.documents || [] };
      },
      async write(changes) {
        const a = await account(email);
        a.config ??= { clients: {}, profile: {}, adjustments: {}, manual: {} };
        if (changes.settings) { const { seq, numbers, ...profile } = changes.settings; a.config.profile = profile; if (seq != null) a.numbers = { seq, numbers }; }
        if (changes.clients) a.config.clients = Object.fromEntries(Object.entries(changes.clients).map(([n, c]) => { const { paths, ...rest } = c; return [n, rest]; }));
        if (changes.edits) a.config.adjustments = changes.edits;
        if (changes.manual) a.config.manual = changes.manual;
        if (changes.assignments) a.config.assignments = changes.assignments;
        if (changes.computers) a.config.computers = changes.computers;
        if (changes.documents) a.documents = changes.documents;
        if (changes.settings || changes.clients || changes.edits || changes.manual || changes.assignments || changes.computers) a.config.updated = new Date(now()).toISOString();
        if (JSON.stringify(a).length > 350_000) throw bad("This account's settings are too large.");
        await saveAccount(a);
        await store.addToSet("accounts", email);
      },
      async recorded(from, to) {
        const out = [];
        for (const m of await monthsWithEntries(email, from, to)) {
          const items = (await store.get(`entries#${sha(email)}#${m}`)) || {};
          for (const [k, e] of Object.entries(items)) if (k !== "expires" && e.date >= from && e.date <= to) out.push(e);
        }
        return out;
      },
    };
  }

  // Every month that may hold this account's entries.
  const entryMonths = (a) => [...new Set([...(a?.months || []), ...months(FIRST_MONTH, new Date(now() + 31 * 864e5).toISOString())])];

  // The plan's end, as first seen by the daily run: how long ago it was (0 with a plan; a plan
  // again forgets it). An account with nothing kept any more counts as long gone.
  async function lapse(email, live) {
    const a = await store.get(acctKey(email));
    if (!a) return live ? 0 : Infinity;
    if (live) { if (a.lapsed) { delete a.lapsed; await saveAccount(a); } return 0; }
    if (!a.lapsed) { a.lapsed = new Date(now()).toISOString(); await saveAccount(a); }
    return now() - Date.parse(a.lapsed);
  }

  // Everything readable kept for one account, and the list of its encrypted records (not their
  // contents: those are the user's computer's, encrypted with a key we never see).
  async function exportAll(email) {
    const a = (await store.get(acctKey(email))) || {};
    const cfg = a.config || {};
    const entries = [];
    for (const m of entryMonths(a).sort()) {
      const items = (await store.get(`entries#${sha(email)}#${m}`)) || {};
      for (const [k, e] of Object.entries(items)) if (k !== "expires") entries.push(e);
    }
    const prefix = `records/${sha(email)}/`;
    const stored = await blobs.list(prefix);
    const approvals = [];
    for (const d of a.documents || []) if (d.approved) approvals.push({ document: d.id, ...(await store.get(`approval#${sha(email)}#${d.id}`)) });
    return {
      settings: { ...(cfg.profile || {}), ...(a.numbers || {}) }, clients: cfg.clients || {}, assignments: cfg.assignments || {}, computers: cfg.computers || {},
      edits: cfg.adjustments || {}, manual: cfg.manual || {}, entries, documents: a.documents || [], ledger: a.ledger || {},
      devices: Object.fromEntries(Object.entries(a.devices || {}).map(([id, d]) => [id, { public: d.public, added: d.added }])),
      records: {
        note: "Each session's full record, encrypted with your record key, which we never see. The originals are on your computer: workstub keeps them in ~/.workstub.",
        items: stored.filter((b) => !b.key.slice(prefix.length).includes("/")).map((b) => ({ session: b.key.slice(prefix.length), bytes: b.bytes })),
      },
      chats: {
        note: "Each kept chat (your agent's transcript of a session, gzipped), encrypted with your record key, which we never see. Kept only while you have keepChats on.",
        items: stored.filter((b) => b.key.startsWith(prefix + "chats/")).map((b) => ({ session: b.key.slice(prefix.length + 6), bytes: b.bytes })),
      },
      approvals: approvals.map(({ expires, ...x }) => x),
      // Payment methods as the app shows them: masked (the values are only ever printed on invoices).
      payment: { methods: (a.payment?.methods || []).map(maskedOf), clients: a.payment?.clients || {} },
    };
  }

  // 90 days after a plan ends: what only Professional made goes (the list of documents made, the
  // clients' approvals, the delivery ledger). Records, entries, settings and invoice numbers stay
  // while the account exists. Safe to run every day: nothing left, nothing written.
  async function dropProfessional(email) {
    const a = await store.get(acctKey(email));
    if (!a || (!a.documents?.length && !Object.keys(a.ledger || {}).length)) return { documents: 0, deliveries: 0 };
    for (const d of a.documents || []) if (d.approved) await store.del(`approval#${sha(email)}#${d.id}`);
    const n = { documents: (a.documents || []).length, deliveries: Object.keys(a.ledger || {}).length };
    delete a.documents;
    a.ledger = {};
    await saveAccount(a);
    return n;
  }

  // Deletes everything kept for one account: entries, encrypted records (every version), the
  // account itself (its payment details with it: they are kept on its item), and its place in the daily run, in that order so a failed run is finished
  // by the next one.
  async function forget(email) {
    const a = await store.get(acctKey(email));
    const ms = entryMonths(a);
    for (const m of ms) await store.del(`entries#${sha(email)}#${m}`);
    for (const d of a?.documents || []) if (d.approved) await store.del(`approval#${sha(email)}#${d.id}`);
    const records = await blobs.removeAll(`records/${sha(email)}/`);
    await store.del(goneKey(email));
    await store.del(acctKey(email));
    await store.removeFromSet("accounts", email);
    return { records };
  }

  return { saveConfig, getConfig, resetKey, saveSession, saveChat, getBlob, chats, deleteChat, deleteChats, deliver, sendDocuments, status, book, inZone, lapse, exportAll, forget, dropProfessional, accounts: () => store.members("accounts"), computers: async (email) => Object.keys((await store.get(acctKey(email)))?.devices || {}).length };
}
