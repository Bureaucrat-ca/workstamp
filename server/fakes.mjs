// The outside world for tests (server/dev.mjs --fake): storage in memory, email kept in a
// mailbox, Stripe answered in memory, a throwaway signing key. No keys, money or network.
//
// Test-only routes (GET, fake mode only):
//   /fake/mail?to=          the last email sent to that address (JSON)
//   /fake/sent?to=          every email sent to that address: subjects and attachment names
//   /fake/schedule          runs the daily delivery now (served by dev.mjs)
//   /fake/blobs             the stored encrypted records: keys and sizes
//   /fake/store             everything kept readable (accounts, entries), as stored
//   /fake/checkout?id=      completes a fake Stripe Checkout and redirects to its success URL
//   /fake/portal?email=     the fake Stripe portal: cancels the plan at once
//   /fake/tamper?id=        flips a byte in a stored link's ciphertext (for verify tests)
//   /fake/clock?add=ms      moves the server's clock forward
//   /fake/fail?email=[&off=1]  makes Stripe fail for that account (or not any more)
import { generateKeyPairSync, randomBytes } from "node:crypto";

export function memoryStore(now = () => Date.now()) {
  const m = new Map();
  const live = (pk) => {
    const r = m.get(pk);
    if (r && r.expires && r.expires * 1000 < now()) { m.delete(pk); return null; }
    return r || null;
  };
  return {
    m,
    async get(pk) { const r = live(pk); return r ? { ...r.value, expires: r.expires } : null; },
    async put(pk, value, expires) { const { expires: _, ...v } = value; m.set(pk, { value: v, expires }); },
    async del(pk) { m.delete(pk); },
    async take(pk) { const r = live(pk); m.delete(pk); return r ? { ...r.value, expires: r.expires } : null; },
    async incr(pk, expires) { const r = live(pk); const n = (r?.value.n ?? 0) + 1; m.set(pk, { value: { n }, expires }); return n; },
    async addToSet(pk, item) { const r = live(pk); const set = new Set(r?.value.set || []); set.add(item); m.set(pk, { value: { set: [...set] } }); },
    async removeFromSet(pk, item) { const r = live(pk); if (r) r.value.set = r.value.set.filter((x) => x !== item); },
    async members(pk) { return live(pk)?.value.set || []; },
  };
}

export function memoryBlobs() {
  const m = new Map();
  return {
    m, async put(k, data) { m.set(k, Buffer.from(data)); }, async get(k) { return m.get(k) || null; },
    async list(prefix) { return [...m].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, bytes: v.length })); },
    async removeAll(prefix) { let n = 0; for (const k of [...m.keys()]) if (k.startsWith(prefix)) { m.delete(k); n++; } return n; },
  };
}

export function fakeStripe(base, now) {
  const sessions = new Map();
  const subs = [];
  const failing = new Set();
  return {
    subs, failing,
    async subscriptionsFor(email) {
      if (failing.has(email)) throw new Error(`Stripe refused the request for ${email}`);
      return subs.filter((s) => s.email === email);
    },
    async cancelSubscription(id) { for (const s of subs) if (s.id === id) s.status = "canceled"; },
    async checkout({ email, lookupKey, seats, success, trial = 0 }) {
      const id = "cs_test_" + randomBytes(6).toString("hex");
      const [plan] = lookupKey.split("_");
      sessions.set(id, { email, plan, seats, success, lookupKey, trial });
      return `${base()}/fake/checkout?id=${id}`;
    },
    async portal(email, back) {
      return subs.some((s) => s.email === email) ? `${base()}/fake/portal?email=${encodeURIComponent(email)}&back=${encodeURIComponent(back)}` : null;
    },
    complete(id) {
      const s = sessions.get(id);
      if (!s) return null;
      sessions.delete(id);
      const days = s.trial || (s.lookupKey.endsWith("_year") ? 365 : 31);
      subs.push({ id: "sub_" + randomBytes(5).toString("hex"), email: s.email, status: s.trial ? "trialing" : "active", plan: s.plan, seats: s.seats, periodEnd: now() + days * 864e5, lookupKey: s.lookupKey });
      return s.success;
    },
    cancel(email) { for (const s of subs) if (s.email === email) s.status = "canceled"; },
  };
}

export function installFakes() {
  let offset = 0;
  const now = () => Date.now() + offset;
  const { privateKey } = generateKeyPairSync("ed25519");
  const mailbox = new Map();
  const sent = [];
  let base = "http://127.0.0.1";
  const store = memoryStore(now);
  const stripe = fakeStripe(() => base, now);
  const deps = {
    store, stripe, now, key: privateKey, alertTo: "owner@workstamp.test", blobs: memoryBlobs(), timestampOf: async () => null, // no timestamp authority offline
    mail: async (to, subject, text, attachments = [], { cc, replyTo } = {}) => {
      mailbox.set(to, { to, subject, text, code: (text.match(/\b\d{6}\b/) || [])[0], attachments: attachments.map((a) => ({ name: a.name, bytes: Buffer.from(a.data, "base64").length })) });
      const copies = [cc ?? []].flat();
      sent.push({ to, subject, attachments: attachments.map((a) => a.name), ...(copies.length ? { cc: copies } : {}), ...(replyTo ? { replyTo } : {}) });
      for (const c of copies) sent.push({ to: c, copyOf: to, subject, attachments: attachments.map((a) => a.name) });
    },
  };
  function page(url, res) {
    const u = new URL(url, "http://x");
    const json = (v, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
    if (u.pathname === "/fake/mail") return json(mailbox.get(u.searchParams.get("to")) || null);
    if (u.pathname === "/fake/sent") return json(sent.filter((m) => m.to === u.searchParams.get("to")));
    if (u.pathname === "/fake/checkout") {
      const to = stripe.complete(u.searchParams.get("id"));
      if (!to) return json({ error: "no such checkout" }, 404);
      res.writeHead(303, { Location: to }); return res.end();
    }
    if (u.pathname === "/fake/portal") {
      stripe.cancel(u.searchParams.get("email"));
      res.writeHead(303, { Location: u.searchParams.get("back") }); return res.end();
    }
    if (u.pathname === "/fake/tamper") {
      const r = store.m.get("link#" + u.searchParams.get("id"));
      if (!r) return json({ error: "no such link" }, 404);
      const d = r.value.data;
      const i = Math.floor(d.length / 2);
      r.value.data = d.slice(0, i) + (d[i] === "A" ? "B" : "A") + d.slice(i + 1);
      return json({ tampered: true });
    }
    if (u.pathname === "/fake/store") return json(Object.fromEntries([...store.m].map(([k, r]) => [k, r.value])));
    if (u.pathname === "/fake/blobs") return json([...deps.blobs.m].map(([k, v]) => ({ key: k, bytes: v.length, data: v.toString("base64") })));
    if (u.pathname === "/fake/fail") { const e = u.searchParams.get("email"); u.searchParams.get("off") ? stripe.failing.delete(e) : stripe.failing.add(e); return json({ failing: [...stripe.failing].length }); }
    if (u.pathname === "/fake/clock") { offset += Number(u.searchParams.get("add") || 0); return json({ now: now() }); }
    return false;
  }
  return { deps, page, setBase: (b) => (base = b) };
}
