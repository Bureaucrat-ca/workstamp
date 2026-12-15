// The account's payment methods (lib/payment.mjs), kept encrypted: on top of the database's own
// encryption at rest, each sensitive value is sealed by the application with envelope encryption.
//   - A write that seals anything asks the key provider for one new data key (AWS KMS
//     GenerateDataKey with the dedicated key alias/workstub-payment: server/outside.mjs kmsKeys),
//     with the account as the encryption context; KMS keeps the key itself, we keep the data key
//     only wrapped by it.
//   - Each value is AES-256-GCM with that data key, bound to its place (account, method, field) as
//     additional data: a value moved to another field or account doesn't open.
//   - Values not changed keep their ciphertext and the data key they were sealed with, so a write
//     never opens anything. Values are opened only to make or preview a document (open).
//   - Local development and tests use localKeys, the same interface with a key in memory.
// Stored on the account item (server/records.mjs: a.payment), never in its config, so no computer
// is ever sent any of it: { keys: { <kid>: <wrapped data key> }, methods: [stored method],
// clients: { <client name>: [method ids] } }.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { MAX_METHODS, lastOf, maskedOf, parseMethod, summaryOf } from "../lib/payment.mjs";
import { Invalid } from "../lib/book.mjs";
import { ApiError } from "../lib/api.mjs";

const empty = () => ({ keys: {}, methods: [], clients: {} });
const AAD = (account, id, field) => `${account}|${id}|${field}`;

// --- Sealing one value ---------------------------------------------------------------------------

// AES-256-GCM: base64 of iv (12) | tag (16) | ciphertext.
export function sealValue(key, aad, text) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
export function openValue(key, aad, sealed) {
  const b = Buffer.from(sealed, "base64"), d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

// The key provider for local development and tests: data keys wrapped (AES-256-GCM) by a master
// key held in memory, the encryption context as additional data, as KMS binds it.
// { generate(context) -> { plaintext, wrapped }, unwrap(wrapped, context) -> plaintext }.
const contextOf = (c) => JSON.stringify(Object.keys(c).sort().map((k) => [k, c[k]]));
export function localKeys(master = randomBytes(32)) {
  return {
    async generate(context) {
      const plaintext = randomBytes(32);
      return { plaintext, wrapped: "local:" + sealValue(master, contextOf(context), plaintext.toString("base64")) };
    },
    async unwrap(wrapped, context) {
      if (!String(wrapped).startsWith("local:")) throw new Error("not a local data key");
      return Buffer.from(openValue(master, contextOf(context), wrapped.slice(6)), "base64");
    },
  };
}

// --- The account's methods -----------------------------------------------------------------------

// keys: the key provider; account: the account's id (the encryption context); read/write: its
// stored payment details; home: the default bank country (your business address's); notify(lines):
// tells the owner what changed (server/records.mjs emails it).
export function paymentBook({ keys, account, read, write, home, now = Date.now, notify }) {
  const load = async () => { const p = (await read()) || empty(); return { keys: { ...p.keys }, methods: [...p.methods], clients: { ...p.clients } }; };
  const find = (p, id) => { const m = p.methods.find((x) => x.id === id); if (!m) throw new ApiError(404, "no such payment method"); return m; };
  const context = { account };
  // Seals the new values of these methods ([[method, secrets]]) with one new data key; keys no
  // value uses any more are dropped.
  async function seal(p, changes) {
    if (changes.some(([, s]) => Object.keys(s).length)) {
      const { plaintext, wrapped } = await keys.generate(context);
      const kid = randomBytes(6).toString("hex");
      try {
        for (const [m, secrets] of changes) for (const [k, v] of Object.entries(secrets)) m.sealed[k] = { k: kid, v: sealValue(plaintext, AAD(account, m.id, k), v), last: lastOf(v) };
      } finally { plaintext.fill(0); }
      p.keys[kid] = wrapped;
    }
    const used = new Set(p.methods.flatMap((m) => Object.values(m.sealed || {}).map((s) => s.k)));
    for (const kid of Object.keys(p.keys)) if (!used.has(kid)) delete p.keys[kid];
  }
  const stamp = () => new Date(now()).toISOString();
  // A method rebuilt from what parseMethod found: its plain fields, the sealed ones it keeps.
  const build = (old, id, parsed) => ({ id, type: parsed.type, country: parsed.country, ...parsed.plain, sealed: Object.fromEntries(parsed.kept.map((k) => [k, old.sealed[k]])), added: old.added ?? stamp(), changed: stamp() });

  return {
    async list() { const p = await load(); return { methods: p.methods.map(maskedOf), country: await home() }; },
    // Every client's choice: { <client>: [ids] } (masked lists and the export).
    async choices() { return (await load()).clients; },
    async add(body) {
      const p = await load();
      if (p.methods.length >= MAX_METHODS) throw new Invalid(`an account has at most ${MAX_METHODS} payment methods`);
      const parsed = parseMethod(body, { country: await home() });
      const m = build({ sealed: {} }, `pm_${randomBytes(5).toString("hex")}`, parsed);
      p.methods.push(m);
      await seal(p, [[m, parsed.secrets]]);
      await write(p);
      await notify([`Added: ${summaryOf(m)}`]);
      return maskedOf(m);
    },
    async change(id, body) {
      const p = await load();
      const old = find(p, id);
      const parsed = parseMethod(body, { old });
      const m = build(old, id, parsed);
      p.methods = p.methods.map((x) => (x.id === id ? m : x));
      await seal(p, [[m, parsed.secrets]]);
      await write(p);
      await notify([`Changed: ${summaryOf(m)} (was ${summaryOf(old)})`]);
      return maskedOf(m);
    },
    async remove(id) {
      const p = await load();
      const old = find(p, id);
      p.methods = p.methods.filter((x) => x.id !== id);
      for (const [c, ids] of Object.entries(p.clients)) { const left = ids.filter((x) => x !== id); if (left.length) p.clients[c] = left; else delete p.clients[c]; }
      await seal(p, []);
      await write(p);
      await notify([`Removed: ${summaryOf(old)}`]);
      return { deleted: id };
    },
    // The methods a client's invoice prints (ids), in the order chosen.
    async chosen(client) { return (await load()).clients[client] || []; },
    // Chooses them (null or []: none).
    async choose(client, ids) {
      const p = await load();
      if (ids != null && (!Array.isArray(ids) || ids.length > MAX_METHODS || ids.some((x) => typeof x !== "string"))) throw new Invalid("paymentMethods must be a list of payment method ids");
      for (const x of ids || []) find(p, x);
      const list = [...new Set(ids || [])];
      if (list.length) p.clients[client] = list; else delete p.clients[client];
      await write(p);
      return list;
    },
    // A client's chosen methods with their values opened, in the account's order, for its invoice.
    async open(client) {
      const p = await load();
      const ids = new Set(p.clients[client] || []);
      const methods = p.methods.filter((m) => ids.has(m.id));
      if (!methods.length) return [];
      const opened = new Map();
      try {
        for (const kid of new Set(methods.flatMap((m) => Object.values(m.sealed).map((s) => s.k)))) opened.set(kid, Buffer.from(await keys.unwrap(p.keys[kid], context)));
        return methods.map(({ sealed, added, changed, label, ...m }) => ({ ...m, ...Object.fromEntries(Object.entries(sealed).map(([k, s]) => [k, openValue(opened.get(s.k), AAD(account, m.id, k), s.v)])) }));
      } finally { for (const k of opened.values()) k.fill(0); }
    },
  };
}
