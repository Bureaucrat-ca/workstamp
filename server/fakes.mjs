// The outside world for tests (server/dev.mjs --fake): storage in memory, email kept in a
// mailbox, Stripe answered in memory, a throwaway signing key. No keys, money or network.
//
// Test-only routes (GET, fake mode only):
//   /fake/mail?to=          the last email sent to that address (JSON)
//   /fake/sent?to=          every email sent to that address: subjects and attachment names
//   /fake/schedule          runs the daily delivery now (served by dev.mjs)
//   /fake/blobs[?heads]     the stored encrypted records: keys and sizes (with heads: the notes
//                           beside them instead, records/<h>/heads/<session>)
//   /fake/store             everything kept readable (accounts, entries), as stored
//   /fake/checkout?id=      completes a fake Stripe Checkout and redirects to its success URL
//   /fake/portal?email=     the fake Stripe portal: cancels the plan at once
//   /fake/tamper?id=        flips a byte in a stored link's ciphertext (for verify tests)
//   /fake/clock?add=ms      moves the server's clock forward
//   /fake/release[?set=v1.2.3]  GitHub's latest release (WORKSTUB_UPDATE_URL in the black-box
//                           tests), v0.0.1 until set
//   /fake/fail?email=[&off=1]  makes Stripe fail for that account (or not any more)
//   /fake/pings             every ping published to the alerts topic: [{ subject, message }]
//   /fake/downloads?set=N   the releases' download total the daily run reads (0 until set)
//   /fake/google-token?email=[&aud=&iss=&expired=1&unverified=1&kid=&key=other]
//                           a Google ID token for that email, signed by the fake Google key
//                           (or, with key=other, by a key Google never published)
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { recipients } from "./outside.mjs";
import { localKeys } from "./payment.mjs";

// Google, faked: the OAuth client ID, the published keys (JWKS) and ID tokens signed with them.
export const GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
export const GOOGLE_KID = "fake-google-1";
export function fakeGoogle(now = () => Date.now()) {
  const google = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const jwk = { ...google.export({ format: "jwk" }), kid: GOOGLE_KID, alg: "RS256", use: "sig" };
  const publicJwk = { kty: jwk.kty, n: jwk.n, e: jwk.e, kid: jwk.kid, alg: jwk.alg, use: jwk.use };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  function token({ email, aud = GOOGLE_CLIENT_ID, iss = "https://accounts.google.com", expired, unverified, kid = GOOGLE_KID, key }) {
    const t = Math.floor(now() / 1000) - (expired ? 7200 : 0);
    const head = b64({ alg: "RS256", kid, typ: "JWT" });
    const body = b64({ iss, aud, azp: aud, sub: "1" + Buffer.from(email).toString("hex").slice(0, 20), email, email_verified: !unverified, name: "Test Person", picture: "https://lh3.googleusercontent.com/a/test", iat: t, exp: t + 3600 });
    const sig = sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key === "other" ? other : google);
    return `${head}.${body}.${sig.toString("base64url")}`;
  }
  return { clientId: GOOGLE_CLIENT_ID, jwks: async () => ({ keys: [publicJwk], maxAge: 3600 }), token };
}

// Google's Identity Services script (accounts.google.com/gsi/client), faked for the browser
// tests: its button signs in as window.fakeGoogleEmail (or google@example.com) at once.
export const FAKE_GSI = `window.google = { accounts: { id: {
  initialize(o) { this.o = o; },
  renderButton(el) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = "Sign in with Google";
    b.onclick = async () => {
      const r = await fetch("/fake/google-token?email=" + encodeURIComponent(window.fakeGoogleEmail || "google@example.com"));
      window.google.accounts.id.o.callback({ credential: (await r.json()).credential });
    };
    el.append(b);
  },
  prompt() {},
} } };`;

// The alerts topic, faked (server/pings.mjs): what would be published, kept in order. No AWS.
export function recordingPublisher() {
  const sent = [];
  return { sent, async publish({ subject, message }) { sent.push({ subject, message }); } };
}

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
    // guard: { field, expect }: written only if the stored item has no such field, or (expect
    // given) it equals expect, like the DynamoDB store's condition. Returns false when refused.
    async put(pk, value, expires, guard) {
      const { expires: _, ...v } = value;
      if (guard) { const now = live(pk)?.value[guard.field]; if (now !== undefined && (guard.expect == null || now !== guard.expect)) return false; }
      m.set(pk, { value: v, expires });
      return true;
    },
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
    async remove(k) { return m.delete(k) ? 1 : 0; },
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
  const google = fakeGoogle(now);
  const pings = recordingPublisher();
  let downloads = 0;
  const deps = {
    publish: pings.publish, downloads: async () => downloads, metric: () => {},
    store, stripe, now, googleClientId: google.clientId, googleJwks: google.jwks, key: privateKey, alertTo: "owner@workstub.test", blobs: memoryBlobs(), paymentKeys: localKeys(), timestampOf: async () => null, // no timestamp authority offline
    mail: async (to, subject, text, attachments = [], { cc, replyTo, html } = {}) => {
      recipients(to, cc); // what SES would be asked: refused the same way (server/outside.mjs)
      mailbox.set(to, { to, subject, text, ...(html ? { html } : {}), code: (text.match(/\b\d{6}\b/) || [])[0], attachments: attachments.map((a) => ({ name: a.name, bytes: Buffer.from(a.data, "base64").length })) });
      const copies = [cc ?? []].flat();
      sent.push({ to, subject, attachments: attachments.map((a) => a.name), ...(copies.length ? { cc: copies } : {}), ...(replyTo ? { replyTo } : {}) });
      for (const c of copies) sent.push({ to: c, copyOf: to, subject, attachments: attachments.map((a) => a.name) });
    },
  };
  let release = "v0.0.1"; // GitHub's latest release, as /fake/release answers it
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
    // An account as kept before record keys were per computer: one key (the first computer's), none per computer.
    if (u.pathname === "/fake/legacy-keys") {
      const r = store.m.get("acct#" + createHash("sha256").update(u.searchParams.get("email")).digest("hex"));
      if (!r) return json({ error: "no such account" }, 404);
      const devices = Object.values(r.value.devices);
      r.value.keyfp = devices.sort((a, b) => a.added.localeCompare(b.added))[0].keyfp;
      for (const d of devices) delete d.keyfp;
      delete r.value.keys;
      return json({ keyfp: r.value.keyfp });
    }
    if (u.pathname === "/fake/pings") return json(pings.sent);
    if (u.pathname === "/fake/downloads") { if (u.searchParams.has("set")) downloads = Number(u.searchParams.get("set")); return json({ downloads }); }
    if (u.pathname === "/fake/store") return json(Object.fromEntries([...store.m].map(([k, r]) => [k, r.value])));
    if (u.pathname === "/fake/blobs") return json([...deps.blobs.m].filter(([k]) => u.searchParams.has("heads") === k.includes("/heads/")).map(([k, v]) => ({ key: k, bytes: v.length, data: v.toString("base64") })));
    if (u.pathname === "/fake/fail") { const e = u.searchParams.get("email"); u.searchParams.get("off") ? stripe.failing.delete(e) : stripe.failing.add(e); return json({ failing: [...stripe.failing].length }); }
    if (u.pathname === "/fake/google-token") return json({ credential: google.token(Object.fromEntries(u.searchParams)) });
    if (u.pathname === "/fake/release") { if (u.searchParams.has("set")) release = u.searchParams.get("set"); return json({ tag_name: release }); }
    if (u.pathname === "/fake/clock") { offset += Number(u.searchParams.get("add") || 0); return json({ now: now() }); }
    return false;
  }
  return { deps, page, setBase: (b) => (base = b) };
}
