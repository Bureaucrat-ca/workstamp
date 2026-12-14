// The account on the server: what computers upload (every account, free or Professional), and
// the paperwork Professional makes from it.
//
// Kept readable, to make documents from (DynamoDB, encrypted at rest):
//   acct#<h>             { email, config: { clients, profile, adjustments, manual, assignments,
//                          updated }, devices: { id: { public, added } }, keyfp, ledger,
//                          oldKeys: record keys replaced (workstub key --new), keyReset: { at, pending },
//                          months: months with entries, lapsed: when the plan was first seen ended,
//                          bytes: the encrypted records' and chats' total size (at most STORAGE_CAP),
//                          counted from what each upload replaces in S3 (storedSize) }
//   entries#<h>#<month>  { "<session>|<date>": entry + { device, sig, receipt } }
// No folder paths: an entry's place is a hash of its folder. Who an entry is for comes from the
// assignments (lib/book.mjs: withClients).
//   approval#<h>#<document>  { receipt, timestamp }: a client's approval, signed by Workstub, and
//                          its RFC 3161 timestamp (the document itself carries approved: { at, by, receipt })
// Kept encrypted with the user's record key, which we never see (S3):
//   records/<h>/<session>        the session's full record
//   records/<h>/chats/<session>  the agent's transcript of it, gzipped (only with keepChats on)
// And readable: chatsgone#<h> { sessions }: chats their owner deleted, never kept again.
// <h> is a hash of the account email.
import { createHash, randomBytes } from "node:crypto";
import { DOCS, daysOf, localDate } from "../lib/deliver.mjs";
import { REVIEW_MS, clientSubject, due, letter, listFor, makeDoc, periodName } from "../lib/paperwork.mjs";
import { verifyEntry } from "../lib/keys.mjs";
import { formats, localeOf, t } from "../lib/i18n.mjs";
import { CLIENT, Invalid, SETTINGS, clientName, mergeAssignments, parseClient, parseEdit, parseManual, parseSettings, withClients } from "../lib/book.mjs";
import { seal } from "../site/seal.js";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const acctKey = (email) => `acct#${sha(email)}`;
const SESSION = /^[\w.-]{1,200}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
export const STORAGE_CAP = 1024 ** 3; // an account's encrypted records, together (abuse protection)
const APPROVE_DAYS = 120; // how long a client's link to approve documents works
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
export function cleanConfig(config) {
  const obj = (v, what) => { if (v != null && (typeof v !== "object" || Array.isArray(v))) throw new Invalid(`${what} must be an object`); return v || {}; };
  const clients = {};
  for (const [name, c] of Object.entries(obj(config.clients, "clients"))) {
    if (NAME_CHARS.test(name)) throw new Invalid(`client name ${JSON.stringify(name.slice(0, 80))} has a character a name can't have`);
    within(`client ${name}`, () => {
      clientName(name);
      const { dueDays, opened, ...rest } = obj(c, "client");
      const parsed = parseClient(pick({ ...rest, ...(dueDays != null ? { paymentTermsDays: dueDays } : {}) }, CLIENT));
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
  return { clients, profile, adjustments, manual, assignments, updated: config.updated };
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

// sign: sign-in tokens (the client's approval link); signProof: receipts anyone may check.
export function records({ store, blobs, mail, now, sign, signProof = sign, signBytes, stamp, bad, HttpError, site = "https://workstub.dev" }) {
  const account = async (email) => (await store.get(acctKey(email))) || { email, devices: {}, ledger: {} };
  // Every write expects the record key the account had when read, so a write that started before
  // workstub key --new can't put the old key back. expect: the key it may replace (resetKey only).
  async function saveAccount(a, expect = a.keyfp) {
    const { expires, ...rest } = a;
    if (!(await store.put(acctKey(a.email), rest, undefined, { field: "keyfp", expect }))) throw bad("Your account's record key just changed. Run: workstub sync");
  }

  // register: whether this token may add a computer not seen before (a computer's own token, not
  // the site's: app.mjs syncer). An account has at most MAX_DEVICES.
  function checkDevice(a, device, register = true) {
    if (!device?.id || !/^[\w-]{8,64}$/.test(device.id) || !/^[\w-]{43}$/.test(device.public || "")) throw bad("This computer's key is missing. Run: workstub sync");
    const known = a.devices[device.id];
    if (known && known.public !== device.public) throw bad("This computer's key doesn't match the one registered for it.");
    if (known) return;
    if (!register) throw new HttpError(403, "Only a signed-in computer can add itself to the account. Sign it in: workstub login");
    if (Object.keys(a.devices).length >= MAX_DEVICES) throw new HttpError(409, `This account has ${MAX_DEVICES} computers already. Write to support@workstub.dev.`);
    a.devices[device.id] = { public: device.public, added: new Date(now()).toISOString() };
  }

  function checkKey(a, keyfp) {
    if (!/^[0-9a-f]{16}$/.test(keyfp || "")) throw bad("This computer has no record key yet. Run: workstub sync");
    a.keyfp ??= keyfp;
    if (a.keyfp === keyfp) return;
    if (a.oldKeys?.includes(keyfp)) throw bad("Your account has a new record key, made on another computer. Enter its recovery code: workstub key --use <code>");
    throw bad("This computer uses a different record key than your account. Enter your recovery code: workstub key --use <code>");
  }

  // Starting over with a new record key (workstub key --new), for someone who lost the recovery
  // code: what was encrypted with the old key (records and chats) can't be read by anyone any
  // more, so it is deleted, and the account takes the new key's fingerprint. The readable entries,
  // settings and documents stay. The old fingerprint is remembered so computers still using it
  // are told what happened, and the owner is emailed. Safe to repeat: keyReset.pending marks a
  // deletion and email not yet done, and asking again for the key it already has changes nothing.
  // fresh: the person signed in just now (app.mjs); needed to change anything, else `stale` is
  // the answer (403). Asking again for the key the account has already (after a crash) needs nothing.
  async function resetKey(email, { keyfp }, { fresh = true, stale = "Sign in again first." } = {}) {
    if (!/^[0-9a-f]{16}$/.test(keyfp || "")) throw bad("The new record key's fingerprint is missing.");
    const a = await account(email);
    if (a.keyfp === keyfp && !a.keyReset?.pending) return { keyfp, deleted: 0 };
    if (!fresh) throw new HttpError(403, stale, { signIn: true });
    if (a.keyfp && a.keyfp !== keyfp) a.oldKeys = [...(a.oldKeys || []).filter((k) => k !== a.keyfp), a.keyfp].slice(-20);
    a.oldKeys = a.oldKeys?.filter((k) => k !== keyfp);
    const at = a.keyReset?.pending ? a.keyReset.at : new Date(now()).toISOString(), was = a.keyfp;
    Object.assign(a, { keyfp, keyReset: { at, pending: true } });
    await saveAccount(a, was);
    const deleted = await blobs.removeAll(`records/${sha(email)}/`);
    a.bytes = 0;
    await mail(email, "Your Workstub record key was replaced", [
      `On ${at.slice(0, 16).replace("T", " ")} UTC, your Workstub account started over with a new record key (workstub key --new).`,
      "The encrypted records and chats made with the old key were deleted. Your hours, clients, settings and documents are unchanged. Your other computers ask for the new recovery code before they sync again.",
      "", "If this wasn't you, sign in at workstub.dev/account and contact support: support@workstub.dev", "", "Workstub · workstub.dev"].join("\n"));
    a.keyReset = { at };
    await saveAccount(a);
    return { keyfp, deleted };
  }

  // The settings every computer shares. The newest copy wins; who each session is for is merged
  // per session, the newest choice winning.
  async function saveConfig(email, { config, device, keyfp }, { register = true } = {}) {
    const a = await account(email);
    checkDevice(a, device, register);
    checkKey(a, keyfp);
    if (!config || typeof config !== "object" || Array.isArray(config) || JSON.stringify(config).length > 200_000) throw bad("Settings are missing or too large.");
    // Newest wins, so a time in the future would win over every later change: more than an hour
    // ahead is a wrong clock; less, it counts as now.
    if (config.updated != null && !ISO(config.updated)) throw bad("Settings' time is missing.");
    if (Date.parse(config.updated) > now() + 3600e3) throw bad("This computer's clock is ahead of the real time. Set it right, then run: workstub sync");
    let clean;
    try { clean = cleanConfig(config); } catch (e) { if (e instanceof Invalid) throw bad(`Your settings can't be synced: ${e.message}`); throw e; }
    const updated = new Date(Math.min(Date.parse(config.updated) || now(), now())).toISOString();
    if (!a.config || !(Date.parse(a.config.updated) > Date.parse(updated))) {
      a.config = { clients: clean.clients, profile: clean.profile, adjustments: clean.adjustments, manual: clean.manual, assignments: a.config?.assignments, updated };
      // Invoice numbers are counted here, so two computers never give out the same one.
      if (a.numbers) Object.assign(a.config.profile, { seq: a.numbers.seq, numbers: a.numbers.numbers });
    }
    a.config.assignments = mergeAssignments(a.config.assignments, clean.assignments);
    await saveAccount(a);
    await store.addToSet("accounts", email);
    return { config: a.config };
  }

  async function getConfig(email) {
    const a = await account(email);
    // The documents made on the account, without who they went to: earnings counts the
    // invoices on each computer, offline.
    const documents = (a.documents || []).map(({ id, made, client, from, to, number, entries, hours, subtotal, total, currency }) => ({ id, made, client, from, to, number, entries, hours, subtotal, total, currency }));
    return { config: a.config || null, keyfp: a.keyfp || null, oldKeys: a.oldKeys || [], documents, deletedChats: await deletedChats(email) };
  }

  // One session: its encrypted record and its readable entries, each signed by the computer.
  // The server stamps what it received: the record's hash and the time.
  async function saveSession(email, { device, keyfp, session, blob, entries }, { register = true } = {}) {
    const a = await account(email);
    checkDevice(a, device, register);
    checkKey(a, keyfp);
    if (!SESSION.test(session?.id || "") || !/^[0-9a-f]{64}$/.test(session?.head || "")) throw bad("The session is missing its id or head.");
    if (typeof blob !== "string" || !/^[A-Za-z0-9+/=]+$/.test(blob) || blob.length > 4_000_000) throw bad("The encrypted record is missing or too large.");
    if (!Array.isArray(entries) || entries.length > 400) throw bad("Too many entries.");
    const pub = a.devices[device.id].public;
    for (const { entry, sig } of entries) {
      if (!entry || entry.session !== session.id || !DATE.test(entry.date || "")) throw bad("An entry doesn't belong to this session.");
      if (entry.place != null && !/^[0-9a-f]{16}$/.test(entry.place)) throw bad("An entry's place must be a hash, not a folder.");
      if (!verifyEntry(entry, String(sig || ""), pub)) throw bad("An entry's signature doesn't match this computer's key.");
    }
    const data = Buffer.from(blob, "base64");
    const recordKey = `records/${sha(email)}/${session.id}`;
    const bytes = Math.max(0, (a.bytes || 0) - (await storedSize(recordKey))) + data.length;
    if (bytes > STORAGE_CAP) throw new HttpError(413, "Your account holds 1 GB of records, the most an account can. Write to support@workstub.dev.");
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
    checkDevice(a, device);
    checkKey(a, keyfp);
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
    for (const e of withClients(found, a.config?.assignments || {})) {
      const seen = bySession.get(e.session);
      if (!seen || e.date < seen.date) bySession.set(e.session, { date: e.date, client: typeof e.client === "string" ? e.client : null });
    }
    return stored.map((b) => { const session = b.key.slice(prefix.length); return { session, client: bySession.get(session)?.client ?? null, date: bySession.get(session)?.date ?? null, bytes: b.bytes }; })
      .sort((x, y) => (y.date || "").localeCompare(x.date || "") || x.session.localeCompare(y.session));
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

  // The client's link to approve the documents or ask about them: a token Workstub signs, naming
  // the account by a hash, the document, and the sha256 of each file sent. Nothing is stored for it.
  // doc: { id, number?, hours?, total?, currency? }.
  function approveLink(a, name, c, items, files, doc) {
    const me = a.config.profile;
    const token = sign({
      kind: "approve", acct: sha(a.email), id: doc.id, client: name, from: me.from || "", locale: localeOf(c, me),
      docs: items.map((i) => ({ doc: i.doc, number: i.doc === "invoice" ? i.period.number ?? doc.number ?? undefined : undefined, ...daysOf(i.period) })),
      files: files.filter(([n]) => !n.endsWith(".json")).map(([, data]) => sha(data)),
      hours: doc.hours ?? undefined, total: doc.total ?? undefined, currency: doc.total != null ? doc.currency : undefined,
      exp: now() + APPROVE_DAYS * 864e5,
    });
    return `${site}/approve#${token}`;
  }

  // Documents by email: to you (the account's address), in English; or the client's copy, in its
  // language, to its billing address copied to its cc list and you, replies coming to you, with
  // the link to approve them (doc: what approveLink names). items: [{ doc, period }]. Returns who it went to.
  async function mailDocuments(a, name, c, items, files, toClient = false, doc = {}) {
    const me = a.config.profile;
    if (toClient) {
      const cc = [...(c.cc || []).slice(0, 5), a.email]; // at most 5 copies (lib/book.mjs), and you
      const approve = doc.id ? approveLink(a, name, c, items, files, doc) : undefined;
      await mail(c.email, clientSubject({ c, me, items }), letter({ name: "", c, me, items, forClient: true, approve }), attach(files), { cc, replyTo: a.email });
      return { to: c.email, cc };
    }
    const one = items.every((i) => periodName(i.period) === periodName(items[0].period));
    await mail(a.email, `Workstub: ${name}, ${items.map((i) => i.doc).join(", ")}${one ? ` for ${periodName(items[0].period)}` : ""}`, letter({ name, c, me, items }), attach(files));
    return { to: a.email };
  }
  // The API's send (lib/api.mjs): documents made from the account's book, by email.
  async function sendDocuments(email, { to, client, items, files, document }) {
    const a = await account(email);
    return mailDocuments(a, client, a.config.clients[client], items, files, to === "client", document);
  }

  async function build(a, name, doc, period, number) {
    const c = a.config.clients[name];
    const me = a.config.profile;
    const { first, last } = daysOf(period);
    const all = await entriesFor(a.email, first, last);
    const list = listFor({ raw: all, edits: a.config.adjustments, manual: a.config.manual, assignments: a.config.assignments, name, period });
    const out = makeDoc({ name, c, me, contractor: contractorOf(a), doc, period, list, number, now: new Date(now()), proof: true });
    a.numbers = { seq: me.seq, numbers: me.numbers };
    // Timestamp (independent authority) and sign each document's proof, so anyone can check it at
    // workstub.dev/verify.
    out.files = await Promise.all(out.files.map(async ([n, data]) => [n, n.endsWith(".json") ? data : Buffer.from(await seal(data, signBytes, stamp))]));
    return out;
  }

  // Delivers everything due for one account: new periods to the contractor, then client copies
  // whose review time is up (made again, so hours changed during the review are in them). Safe to
  // run again: a period is emailed once, and a failed send is retried next time.
  async function deliver(email, log = () => {}) {
    const a = await account(email);
    if (!a.config) return;
    await inZone(a.config.profile.tz, async () => {
      const at = new Date(now());
      a.ledger ||= {};
      for (const { name, doc, period } of due(a.config.clients, a.ledger, at)) {
        const t = a.ledger[name][doc];
        t.periods.push({ ...period });
        t.next = period.until;
        t.nextDay = localDate(period.until);
      }
      await saveAccount(a);
      for (const [name, c] of Object.entries(a.config.clients)) {
        const waiting = DOCS.flatMap((doc) => (a.ledger[name]?.[doc]?.periods || []).filter((p) => !p.emailed).map((period) => ({ doc, period })));
        const files = [], sent = [];
        for (const w of waiting) {
          const out = await build(a, name, w.doc, w.period, w.period.number);
          if (out.empty) { w.period.emailed = "nothing"; continue; }
          w.period.number ??= out.invoice?.number;
          files.push(...out.files);
          sent.push(w);
        }
        if (sent.length) {
          await mailDocuments(a, name, c, sent, files);
          for (const w of sent) Object.assign(w.period, { emailed: at.toISOString(), clientDue: c.sendToClient && c.email ? new Date(at.getTime() + REVIEW_MS).toISOString() : undefined });
          log(`${name}: ${sent.map((w) => w.doc).join(", ")}`);
        }
        await saveAccount(a);
        if (!(c.sendToClient && c.email)) continue;
        const ready = DOCS.flatMap((doc) => (a.ledger[name]?.[doc]?.periods || []).filter((p) => p.clientDue && !p.clientSent && Date.parse(p.clientDue) <= at.getTime()).map((period) => ({ doc, period })));
        if (!ready.length) continue;
        const copies = [];
        let invoice;
        for (const r of ready) { const out = await build(a, name, r.doc, r.period, r.period.number); copies.push(...out.files); invoice ??= out.invoice; }
        if (copies.length) {
          // Listed with the documents, so the client's approval shows there.
          const id = randomBytes(6).toString("hex");
          const hours = invoice ? Math.round(invoice.lines.reduce((s, l) => s + l.hours, 0) * 100) / 100 : undefined;
          const sent = await mailDocuments(a, name, c, ready, copies, true, { id, number: invoice?.number, hours, total: invoice?.total, currency: invoice?.currency });
          const days = ready.flatMap((r) => Object.values(daysOf(r.period))).sort();
          a.documents = [...(a.documents || []), { id, made: at.toISOString(), client: name, from: days[0], to: days.at(-1), number: invoice?.number || null, files: copies.map(([n]) => n).filter((n) => !n.endsWith(".json")), sent: { ...sent, at: at.toISOString() }, scheduled: true }].slice(-500);
        }
        for (const r of ready) r.period.clientSent = at.toISOString();
        await saveAccount(a);
        log(`${name}: copy to ${c.email}`);
      }
    });
  }

  // The client's side of a link to approve documents (app.mjs checks the token): what was sent,
  // and approving it or asking a question. Approving is recorded once: Workstub signs what was
  // approved (the files' hashes) with the time, has that timestamped by an independent authority,
  // and emails the contractor. A question is emailed to the contractor, replies going to the client.
  async function approval(p, { action, by, message } = {}) {
    const a = await store.get(`acct#${p.acct}`);
    const doc = a?.documents?.find((d) => d.id === p.id);
    if (!doc) throw bad(t(p.locale, "approve.gone"));
    const f = formats(p.locale), L = (k, v) => t(p.locale, k, { from: p.from || t(p.locale, "yourContractor"), ...v });
    const what = formats("en-CA").list(p.docs.map((d) => `the ${{ timesheet: "timesheet", report: "work report", invoice: "invoice" }[d.doc]}${d.number ? ` ${d.number}` : ""}`));
    const days = p.docs.flatMap((d) => [d.first, d.last]).sort(), en = formats("en-CA");
    const when = `${en.short(days[0])} to ${en.short(days.at(-1))}`;
    const view = (extra = {}) => ({
      locale: p.locale, from: p.from, client: p.client,
      docs: p.docs.map((d) => ({ name: t(p.locale, d.doc) + (d.number ? ` ${t(p.locale, "number", { n: d.number })}` : ""), period: t(p.locale, "range", { from: f.short(d.first), to: f.short(d.last) }) })),
      hours: p.hours != null ? f.hours(p.hours) : null, amount: p.total != null ? f.money(p.total, p.currency) : null,
      approved: doc.approved ? { at: doc.approved.at, by: doc.approved.by, text: L("approve.approvedOn", { date: f.long(doc.approved.at), by: doc.approved.by ? L("approve.byName", { name: doc.approved.by }) : "" }) } : null,
      text: Object.fromEntries(["title", "intro", "from", "documents", "approve", "by", "question", "message", "send", "note", "asked"].map((k) => [k, L(`approve.${k}`)]).concat([["client", L("client")], ["period", L("period")], ["hours", L("hours")], ["amount", L("amount")]])),
      ...extra,
    });
    if (!action) return view();
    if (action === "approve") {
      if (!doc.approved) {
        by = String(by ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || undefined;
        const at = new Date(now()).toISOString();
        const receipt = signProof({ kind: "approval", account: p.acct.slice(0, 16), document: p.id, client: p.client, docs: p.docs, files: p.files, by, t: at });
        const token = await stamp(createHash("sha256").update(receipt).digest());
        await store.put(`approval#${p.acct}#${p.id}`, { receipt, timestamp: token ? Buffer.from(token).toString("base64") : null });
        doc.approved = { at, ...(by ? { by } : {}), receipt };
        await saveAccount(a);
        await mail(a.email, `${p.client} approved ${what}`, [`${p.client} approved ${what} (${when})${by ? `, as ${by}` : ""}, on ${at.slice(0, 16).replace("T", " ")} UTC.`, "",
          "Workstub signed the approval with the hashes of the files you sent and had it timestamped independently. It is listed with your documents in the app.", "", "Workstub · workstub.dev"].join("\n"));
      }
      return view();
    }
    if (action === "question") {
      message = String(message ?? "").trim();
      if (!message || message.length > 2000) throw bad("Write a question of at most 2000 characters.");
      const replyTo = a.config?.clients?.[p.client]?.email;
      await mail(a.email, `Question from ${p.client} about ${what}`, [`${p.client} asked about ${what} (${when}):`, "", message, "",
        replyTo ? `Reply to this email to answer them at ${replyTo}.` : `${p.client} has no email address in your settings any more; answer them directly.`, "", "Workstub · workstub.dev"].join("\n"), [], replyTo ? { replyTo } : {});
      return view({ asked: true });
    }
    throw bad("action is approve or question.");
  }

  async function status(email) {
    const a = await account(email);
    return { config: a.config || null, ledger: a.ledger || {}, devices: Object.keys(a.devices).length };
  }

  // The book of one account, for the API (lib/api.mjs). Changes made here count as the newest
  // settings, so each computer takes them on its next sync.
  function book(email) {
    return {
      chats: { list: () => chats(email), remove: (session) => deleteChat(email, session), removeAll: () => deleteChats(email) },
      async read() {
        const a = await account(email);
        const cfg = a.config || {};
        return { settings: { ...cfg.profile, ...(a.numbers || {}) }, clients: cfg.clients || {}, edits: cfg.adjustments || {}, manual: cfg.manual || {}, assignments: cfg.assignments || {}, documents: a.documents || [] };
      },
      async write(changes) {
        const a = await account(email);
        a.config ??= { clients: {}, profile: {}, adjustments: {}, manual: {} };
        if (changes.settings) { const { seq, numbers, ...profile } = changes.settings; a.config.profile = profile; if (seq != null) a.numbers = { seq, numbers }; }
        if (changes.clients) a.config.clients = Object.fromEntries(Object.entries(changes.clients).map(([n, c]) => { const { paths, ...rest } = c; return [n, rest]; }));
        if (changes.edits) a.config.adjustments = changes.edits;
        if (changes.manual) a.config.manual = changes.manual;
        if (changes.assignments) a.config.assignments = changes.assignments;
        if (changes.documents) a.documents = changes.documents;
        if (changes.settings || changes.clients || changes.edits || changes.manual || changes.assignments) a.config.updated = new Date(now()).toISOString();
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
      settings: { ...(cfg.profile || {}), ...(a.numbers || {}) }, clients: cfg.clients || {}, assignments: cfg.assignments || {},
      edits: cfg.adjustments || {}, manual: cfg.manual || {}, entries, documents: a.documents || [], ledger: a.ledger || {},
      devices: a.devices || {},
      records: {
        note: "Each session's full record, encrypted with your record key, which we never see. The originals are on your computer: workstub keeps them in ~/.workstub.",
        items: stored.filter((b) => !b.key.slice(prefix.length).includes("/")).map((b) => ({ session: b.key.slice(prefix.length), bytes: b.bytes })),
      },
      chats: {
        note: "Each kept chat (your agent's transcript of a session, gzipped), encrypted with your record key, which we never see. Kept only while you have keepChats on.",
        items: stored.filter((b) => b.key.startsWith(prefix + "chats/")).map((b) => ({ session: b.key.slice(prefix.length + 6), bytes: b.bytes })),
      },
      approvals: approvals.map(({ expires, ...x }) => x),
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
  // account itself, and its place in the daily run, in that order so a failed run is finished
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

  return { saveConfig, getConfig, resetKey, saveSession, saveChat, chats, deleteChat, deleteChats, approval, deliver, sendDocuments, status, book, inZone, lapse, exportAll, forget, dropProfessional, accounts: () => store.members("accounts") };
}
