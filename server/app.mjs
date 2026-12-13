// The Workstamp API. One handler shared by the local server (server/dev.mjs) and AWS Lambda
// (server/lambda.mjs). Everything outside (storage, email, Stripe, clock, key) comes in through
// `deps`, so tests swap in fakes and nothing here reaches the network on its own.
//
// Stripe is the only record of who pays: subscriptions carry the account email in their
// metadata, and the plan token the CLI keeps is re-derived from Stripe on each refresh.
//
// Routes (JSON in, JSON out):
//   POST /api/login           {email}            emails a 6-digit code
//   POST /api/login/verify    {email, code}      -> {session}
//   GET  /api/plan            Bearer session     -> {plan, seats, until, token}
//   POST /api/checkout        Bearer session, {plan, interval, variant, seats} -> {url}
//   POST /api/portal          Bearer session     -> {url}
//   POST /api/stamp           Bearer plan, {root, doc, count} -> {receipt}
//   POST /api/links           Bearer plan, {data}  -> {id}       (data is ciphertext, base64url)
//   GET  /api/links/<id>                          -> {data}
//   DELETE /api/links/<id>    Bearer plan
//   GET  /api/keys                                -> {ed25519}
import { createHash, createPublicKey, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { rawPublicKey, readToken, signToken } from "../lib/tokens.mjs";

const DAY = 864e5;
const SESSION_DAYS = 90;
const PLAN_GRACE = 3 * DAY;
const LIVE = ["active", "trialing", "past_due"];
const PLANS = ["solo", "team"];
const MAX_LINK = 200_000; // bytes of ciphertext
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);
const sha = (s) => createHash("sha256").update(s).digest("hex");

export function api(deps) {
  const { store, mail, stripe, now = () => Date.now(), key, site = "https://workstamp.dev" } = deps;
  const pub = createPublicKey(key); // tokens are checked against the key this server signs with
  const sign = (p) => signToken(p, key);
  const read = (t, kind) => readToken(t, kind, now(), pub);

  // At most `limit` events per `windowMs` for one key; counts expire on their own.
  async function limit(name, max, windowMs) {
    const slot = Math.floor(now() / windowMs);
    const n = await store.incr(`rate#${name}#${slot}`, Math.ceil(((slot + 1) * windowMs) / 1000) + 60);
    if (n > max) throw new HttpError(429, "Too many attempts. Try again later.");
  }

  function bearer(headers, kind) {
    const m = /^Bearer (.+)$/.exec(headers.authorization || "");
    const t = m && read(m[1], kind);
    if (!t) throw new HttpError(401, kind === "plan" ? "A paid plan is needed for this. Run: workstamp plan" : "Sign in first. Run: workstamp login");
    return t;
  }

  async function login({ email }, ip) {
    email = String(email || "").trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad("Enter a valid email address.");
    await limit(`login#${sha(email)}`, 5, 3600e3);
    await limit(`login-ip#${ip}`, 20, 3600e3);
    await limit("login-all", 600, 3600e3); // bounds email sent if the per-address limit is dodged
    const code = String(randomInt(0, 1e6)).padStart(6, "0");
    await store.put(`code#${sha(email)}`, { code: sha(code), tries: 0 }, Math.floor(now() / 1000) + 900);
    await mail(email, "Your Workstamp sign-in code", `Your code is ${code}\n\nIt works for 15 minutes. If you didn't ask for it, ignore this email.\n\nWorkstamp · workstamp.dev`);
    return { sent: true };
  }

  async function verifyCode({ email, code }) {
    email = String(email || "").trim().toLowerCase();
    const k = `code#${sha(email)}`;
    const rec = await store.get(k);
    if (!rec) throw bad("That code has expired. Ask for a new one.");
    if (rec.tries >= 5) { await store.del(k); throw bad("Too many wrong codes. Ask for a new one."); }
    const given = Buffer.from(sha(String(code || "").trim()));
    if (!timingSafeEqual(given, Buffer.from(rec.code))) {
      await store.put(k, { ...rec, tries: rec.tries + 1 }, rec.expires);
      throw bad("That code isn't right.");
    }
    await store.del(k);
    return { session: sign({ kind: "session", email, exp: now() + SESSION_DAYS * DAY }) };
  }

  async function subscriptionOf(email) {
    const subs = await stripe.subscriptionsFor(email);
    return subs.filter((s) => LIVE.includes(s.status) && PLANS.includes(s.plan)).sort((a, b) => b.periodEnd - a.periodEnd)[0] || null;
  }

  async function plan(headers) {
    const { email } = bearer(headers, "session");
    const sub = await subscriptionOf(email);
    if (!sub) return { email, plan: null };
    const until = sub.periodEnd + PLAN_GRACE;
    return { email, plan: sub.plan, seats: sub.seats, until, token: sign({ kind: "plan", email, plan: sub.plan, seats: sub.seats, exp: until }) };
  }

  async function checkout(headers, { plan: p = "solo", interval = "month", variant = "a", seats = 1 }) {
    const { email } = bearer(headers, "session");
    if (!PLANS.includes(p)) throw bad("Unknown plan.");
    if (!["month", "year"].includes(interval)) throw bad("Unknown billing interval.");
    if (!["a", "b"].includes(variant)) variant = "a";
    seats = p === "team" ? Math.min(Math.max(1, Math.floor(Number(seats) || 1)), 100) : 1;
    if (await subscriptionOf(email)) throw bad("You already have a plan. Manage it with: workstamp plan --manage");
    const url = await stripe.checkout({ email, lookupKey: `${p}_${variant}_${interval}`, seats, success: `${site}/account?paid=1`, cancel: `${site}/account` });
    return { url };
  }

  async function portal(headers) {
    const { email } = bearer(headers, "session");
    const url = await stripe.portal(email, `${site}/account`);
    if (!url) throw bad("No plan to manage yet.");
    return { url };
  }

  // A stamp: Workstamp's signature that a record root (and optionally a document hash, such as
  // an invoice's) existed at this time. Nothing else about the work is sent or kept.
  async function stamp(headers, { root, doc, count }) {
    const p = bearer(headers, "plan");
    const hex64 = (x) => /^[0-9a-f]{64}$/.test(String(x));
    if (!hex64(root)) throw bad("root must be a sha256 hex digest.");
    if (doc !== undefined && !hex64(doc)) throw bad("doc must be a sha256 hex digest.");
    await limit(`stamp#${sha(p.email)}`, 500, DAY);
    return { receipt: sign({ kind: "stamp", root, doc, n: Math.max(0, Number(count) | 0), t: new Date(now()).toISOString() }) };
  }

  async function createLink(headers, { data }) {
    const p = bearer(headers, "plan");
    if (typeof data !== "string" || !/^[A-Za-z0-9_-]+$/.test(data)) throw bad("data must be base64url ciphertext.");
    if (data.length > MAX_LINK) throw new HttpError(413, "That invoice is too large to share.");
    await limit(`links#${sha(p.email)}`, 200, DAY);
    const id = randomBytes(9).toString("base64url");
    await store.put(`link#${id}`, { data, owner: sha(p.email), created: now() }, Math.floor(now() / 1000) + 400 * 86400);
    return { id };
  }

  async function getLink(id) {
    const rec = /^[A-Za-z0-9_-]{8,32}$/.test(id) && (await store.get(`link#${id}`));
    if (!rec) throw new HttpError(404, "This link doesn't exist or was deleted.");
    return { data: rec.data, created: new Date(rec.created).toISOString() };
  }

  async function deleteLink(headers, id) {
    const p = bearer(headers, "plan");
    const rec = await store.get(`link#${id}`);
    if (!rec || rec.owner !== sha(p.email)) throw new HttpError(404, "No such link.");
    await store.del(`link#${id}`);
    return { deleted: true };
  }

  return async function handle({ method, path, headers = {}, body = {}, ip = "?" }) {
    const link = /^\/api\/links\/([^/]+)$/.exec(path);
    if (method === "POST" && path === "/api/login") return login(body, ip);
    if (method === "POST" && path === "/api/login/verify") return verifyCode(body);
    if (method === "GET" && path === "/api/plan") return plan(headers);
    if (method === "POST" && path === "/api/checkout") return checkout(headers, body);
    if (method === "POST" && path === "/api/portal") return portal(headers);
    if (method === "POST" && path === "/api/stamp") return stamp(headers, body);
    if (method === "POST" && path === "/api/links") return createLink(headers, body);
    if (method === "GET" && link) return getLink(link[1]);
    if (method === "DELETE" && link) return deleteLink(headers, link[1]);
    if (method === "GET" && path === "/api/keys") return { ed25519: rawPublicKey(key) };
    throw new HttpError(404, "Not found.");
  };
}

// The node:http glue used by dev.mjs and lambda.mjs: parse, call, answer JSON with CORS for the site.
export async function respond(handle, { method, url, headers, rawBody, ip }, site) {
  const cors = { "Access-Control-Allow-Origin": site, "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS", Vary: "Origin" };
  if (method === "OPTIONS") return { status: 204, headers: cors, body: "" };
  let body = {};
  try {
    if (rawBody && rawBody.length) body = JSON.parse(rawBody);
    if (rawBody && rawBody.length > 300_000) throw new HttpError(413, "Too large.");
    const path = new URL(url, "http://x").pathname;
    const out = await handle({ method, path, headers, body, ip });
    return { status: 200, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(out) };
  } catch (e) {
    const status = e instanceof HttpError ? e.status : e instanceof SyntaxError ? 400 : 500;
    if (status === 500) console.error(e);
    return { status, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ error: status === 500 ? "Something went wrong on our side." : e.message }) };
  }
}
