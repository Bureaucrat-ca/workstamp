// Workstamp Professional on the server: what computers upload, and the paperwork made from it.
//
// Kept readable, to make documents from (DynamoDB, encrypted at rest):
//   acct#<h>             { email, config: { clients, profile, adjustments, manual, assignments,
//                          updated }, devices: { id: { public, added } }, keyfp, ledger,
//                          months: months with entries, lapsed: when the plan was first seen ended }
//   entries#<h>#<month>  { "<session>|<date>": entry + { device, sig, receipt } }
// No folder paths: an entry's place is a hash of its folder. Who an entry is for comes from the
// assignments (lib/book.mjs: withClients).
// Kept encrypted with the user's record key, which we never see (S3):
//   records/<h>/<session>  the session's full record
// <h> is a hash of the account email.
import { createHash } from "node:crypto";
import { DOCS, localDate } from "../lib/deliver.mjs";
import { REVIEW_MS, clientSubject, due, letter, listFor, makeDoc, periodName, resolvePeriod, NeedsSetup } from "../lib/paperwork.mjs";
import { verifyEntry } from "../lib/keys.mjs";
import { mergeAssignments } from "../lib/book.mjs";
import { seal } from "../site/seal.js";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const acctKey = (email) => `acct#${sha(email)}`;
const SESSION = /^[\w.-]{1,200}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
// Accounts that synced before `months` was kept have no list of their entry months: for those,
// every month from before the first sync to next month is looked at.
const FIRST_MONTH = "2025-01";

// Periods are calendar periods in the user's time zone; Node reads TZ on every date operation.
async function inZone(tz, fn) {
  const before = process.env.TZ;
  if (tz) process.env.TZ = tz;
  try { return await fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

const months = (from, until) => {
  const out = [];
  for (let d = new Date(from.slice(0, 7) + "-01T00:00:00Z"); d.toISOString().slice(0, 7) <= until.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) out.push(d.toISOString().slice(0, 7));
  return out;
};

export function records({ store, blobs, mail, now, sign, signBytes, stamp, bad }) {
  const account = async (email) => (await store.get(acctKey(email))) || { email, devices: {}, ledger: {} };
  const saveAccount = (a) => { const { expires, ...rest } = a; return store.put(acctKey(a.email), rest); };

  function checkDevice(a, device) {
    if (!device?.id || !/^[\w-]{8,64}$/.test(device.id) || !/^[\w-]{43}$/.test(device.public || "")) throw bad("This computer's key is missing. Run: workstamp sync");
    const known = a.devices[device.id];
    if (known && known.public !== device.public) throw bad("This computer's key doesn't match the one registered for it.");
    a.devices[device.id] ??= { public: device.public, added: new Date(now()).toISOString() };
  }

  function checkKey(a, keyfp) {
    if (!/^[0-9a-f]{16}$/.test(keyfp || "")) throw bad("This computer has no record key yet. Run: workstamp sync");
    a.keyfp ??= keyfp;
    if (a.keyfp !== keyfp) throw bad("This computer uses a different record key than your account. Enter your recovery code: workstamp key --use <code>");
  }

  // The settings every computer shares. The newest copy wins; who each session is for is merged
  // per session, the newest choice winning.
  async function saveConfig(email, { config, device, keyfp }) {
    const a = await account(email);
    checkDevice(a, device);
    checkKey(a, keyfp);
    if (!config || typeof config !== "object" || JSON.stringify(config).length > 200_000) throw bad("Settings are missing or too large.");
    if (!a.config || !(Date.parse(a.config.updated) > Date.parse(config.updated))) {
      const clients = {};
      for (const [name, c] of Object.entries(config.clients || {})) { const { paths, ...rest } = c; clients[name] = rest; }
      a.config = { clients, profile: config.profile || {}, adjustments: config.adjustments || {}, manual: config.manual || {}, assignments: a.config?.assignments, updated: config.updated || new Date(now()).toISOString() };
      // Invoice numbers are counted here, so two computers never give out the same one.
      if (a.numbers) Object.assign(a.config.profile, { seq: a.numbers.seq, numbers: a.numbers.numbers });
    }
    a.config.assignments = mergeAssignments(a.config.assignments, config.assignments);
    await saveAccount(a);
    await store.addToSet("accounts", email);
    return { config: a.config };
  }

  async function getConfig(email) {
    const a = await account(email);
    return { config: a.config || null, keyfp: a.keyfp || null };
  }

  // One session: its encrypted record and its readable entries, each signed by the computer.
  // The server stamps what it received: the record's hash and the time.
  async function saveSession(email, { device, keyfp, session, blob, entries }) {
    const a = await account(email);
    checkDevice(a, device);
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
    await blobs.put(`records/${sha(email)}/${session.id}`, data);
    const receipt = sign({ kind: "record", account: sha(email).slice(0, 16), session: session.id, head: session.head, record: sha(data), t: new Date(now()).toISOString() });
    const byMonth = new Map();
    for (const { entry, sig } of entries) {
      const m = entry.date.slice(0, 7);
      if (!byMonth.has(m)) byMonth.set(m, (await store.get(`entries#${sha(email)}#${m}`)) || {});
      byMonth.get(m)[entry.key] = { ...entry, device: device.id, sig, receipt };
    }
    for (const [m, items] of byMonth) { const { expires, ...rest } = items; await store.put(`entries#${sha(email)}#${m}`, rest); }
    a.months = [...new Set([...(a.months || []), ...byMonth.keys()])].sort();
    await saveAccount(a);
    return { receipt };
  }

  // Every recorded entry in these months, whoever it is for (listFor picks the client's).
  async function entriesFor(email, from, until) {
    const out = [];
    for (const m of months(from, until)) {
      const items = (await store.get(`entries#${sha(email)}#${m}`)) || {};
      for (const [k, e] of Object.entries(items)) if (k !== "expires") out.push(e);
    }
    return out;
  }

  const contractorOf = (a) => ({ name: a.config.profile.from || a.email, email: a.config.profile.email || a.email });
  // A client's copy goes to its billing address, copied to its cc list and you; replies come to you.
  const sendCopy = (a, c, items, files) => mail(c.email, clientSubject({ c, me: a.config.profile, items }), letter({ name: "", c, me: a.config.profile, items, forClient: true }), attach(files), { cc: [...(c.cc || []), a.email], replyTo: a.email });
  const attach = (files) => files.filter(([n]) => !n.endsWith(".json")).map(([n, data]) => ({ name: n, data: data.toString("base64") }));

  async function build(a, name, doc, period, number) {
    const c = a.config.clients[name];
    const me = a.config.profile;
    const all = await entriesFor(a.email, period.from, period.until);
    const list = listFor({ raw: all, edits: a.config.adjustments, manual: a.config.manual, assignments: a.config.assignments, name, period });
    const out = makeDoc({ name, c, me, contractor: contractorOf(a), doc, period, list, number, now: new Date(now()), proof: true });
    a.numbers = { seq: me.seq, numbers: me.numbers };
    // Timestamp (independent authority) and sign each document's proof, so anyone can check it at
    // workstamp.dev/verify.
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
          await mail(email, `Workstamp: ${name}, ${sent.map((w) => w.doc).join(", ")}`, letter({ name, c, me: a.config.profile, items: sent }), attach(files));
          for (const w of sent) Object.assign(w.period, { emailed: at.toISOString(), clientDue: c.sendToClient && c.email ? new Date(at.getTime() + REVIEW_MS).toISOString() : undefined });
          log(`${name}: ${sent.map((w) => w.doc).join(", ")}`);
        }
        await saveAccount(a);
        if (!(c.sendToClient && c.email)) continue;
        const ready = DOCS.flatMap((doc) => (a.ledger[name]?.[doc]?.periods || []).filter((p) => p.clientDue && !p.clientSent && Date.parse(p.clientDue) <= at.getTime()).map((period) => ({ doc, period })));
        if (!ready.length) continue;
        const copies = [];
        for (const r of ready) { const out = await build(a, name, r.doc, r.period, r.period.number); copies.push(...out.files); }
        if (copies.length) await sendCopy(a, c, ready, copies);
        for (const r of ready) r.period.clientSent = at.toISOString();
        await saveAccount(a);
        log(`${name}: copy to ${c.email}`);
      }
    });
  }

  // Makes one document now, by hand: returned to the computer, and emailed if asked.
  async function make(email, { client, doc, period: spec = "current", email: send = false, toClient = false }) {
    const a = await account(email);
    const c = a.config?.clients?.[client];
    if (!c) throw bad(`No client ${client} on your account yet. Run: workstamp sync`);
    if (!DOCS.includes(doc)) throw bad("doc is timesheet, report or invoice.");
    if (toClient && !c.email) throw bad(`No email for ${client}: workstamp client ${client} --email billing@example.com`);
    return inZone(a.config.profile.tz, async () => {
      const delivered = (a.ledger?.[client]?.[doc]?.periods || []).filter((p) => p.emailed && p.emailed !== "nothing");
      let period;
      try { period = resolvePeriod(c, doc, spec, new Date(now()), delivered); } catch (e) { if (e instanceof NeedsSetup) throw bad(e.message); throw e; }
      let out;
      try { out = await build(a, client, doc, period, period.number); } catch (e) { if (e instanceof NeedsSetup) throw bad(e.message); throw e; }
      await saveAccount(a);
      if (out.empty) return { period, files: [] };
      const items = [{ doc, period }];
      if (send) await mail(email, `Workstamp: ${client}, ${doc} for ${periodName(period)}`, letter({ name: client, c, me: a.config.profile, items }), attach(out.files));
      if (toClient) await sendCopy(a, c, items, out.files);
      return { period, files: out.files.map(([name, data]) => ({ name, data: data.toString("base64") })) };
    });
  }

  async function status(email) {
    const a = await account(email);
    return { config: a.config || null, ledger: a.ledger || {}, devices: Object.keys(a.devices).length };
  }

  // The book of one account, for the API (lib/api.mjs). Changes made here count as the newest
  // settings, so each computer takes them on its next sync.
  function book(email) {
    return {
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
        for (const m of months(from, to)) {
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
    return {
      settings: { ...(cfg.profile || {}), ...(a.numbers || {}) }, clients: cfg.clients || {}, assignments: cfg.assignments || {},
      edits: cfg.adjustments || {}, manual: cfg.manual || {}, entries, documents: a.documents || [], ledger: a.ledger || {},
      devices: a.devices || {},
      records: {
        note: "Each session's full record, encrypted with your record key, which we never see. The originals are on your computer: workstamp keeps them in ~/.workstamp.",
        items: (await blobs.list(prefix)).map((b) => ({ session: b.key.slice(prefix.length), bytes: b.bytes })),
      },
    };
  }

  // Deletes everything kept for one account: entries, encrypted records (every version), the
  // account itself, and its place in the daily run, in that order so a failed run is finished
  // by the next one.
  async function forget(email) {
    const a = await store.get(acctKey(email));
    const ms = entryMonths(a);
    for (const m of ms) await store.del(`entries#${sha(email)}#${m}`);
    const records = await blobs.removeAll(`records/${sha(email)}/`);
    await store.del(acctKey(email));
    await store.removeFromSet("accounts", email);
    return { records };
  }

  return { saveConfig, getConfig, saveSession, deliver, make, status, book, inZone, lapse, exportAll, forget, accounts: () => store.members("accounts") };
}
