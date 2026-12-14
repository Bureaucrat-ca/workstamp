// The Workstub API. One handler shared by the local server (server/dev.mjs) and AWS Lambda
// (server/lambda.mjs). Everything outside (storage, email, Stripe, clock, key) comes in through
// `deps`, so tests swap in fakes and nothing here reaches the network on its own.
//
// Stripe is the only record of who pays: subscriptions carry the account email in their
// metadata, and the plan token the CLI keeps is re-derived from Stripe on each refresh.
//
// Routes (JSON in, JSON out):
//   POST /api/login           {email}            emails a 6-digit code
//   POST /api/login/verify    {email, code}      -> {session}
//   POST /api/login/google    {credential}       -> {session}   (a Google ID token, server/google.mjs)
//   GET  /api/config                             -> {googleClientId}   for the site's Google button
//   GET  /api/plan            Bearer session     -> {plan, seats, until, token}
//   POST /api/login/oauth     Bearer mcp           -> {session}   the plugin's helper signs a computer in
//                             through the MCP sign-in (browser), then keeps a session like an emailed code's
//   POST /api/checkout        Bearer session, {plan: "pro"} -> {url}   (charged from day one; no trial)
//   POST /api/portal          Bearer session     -> {url}
//   POST /api/stamp           Bearer plan, {root, doc, count} -> {receipt}
//   POST /api/deliver         Bearer plan, {subject, text, attachments:[{name, data}], to?}
//                             emails a delivery (timesheet, report, invoice) to the account's own address,
//                             or to the client's address with the account copied and as the reply-to
//   GET  /api/keys                                -> {ed25519}
//   POST /api/approval        {token, action?: "approve"|"question", by?, message?}   the client's
//                             link to approve documents (site/approve.html): what was sent and
//                             whether it is approved; approve it, or email the contractor a question
//   The account's records (server/records.mjs), free and Professional alike, Bearer session or plan:
//   POST /api/sync/config     {config, device, keyfp}        settings shared by your computers
//   GET  /api/sync/config                                    -> {config, keyfp, oldKeys, documents, deletedChats}
//   POST /api/sync/key        {keyfp}                        starts over with a new record key:
//                             deletes the records and chats made with the old one -> {keyfp, deleted}
//   POST /api/sync/session    {device, keyfp, session, blob, entries}  -> {receipt}
//   POST /api/sync/chat       {device, keyfp, session, blob}  a session's chat, encrypted (keepChats on;
//                             Bearer plan: Professional only)
//                             a chat deleted by its owner isn't kept again -> {kept} or {deleted}
//   DELETE /api/sync/chats                                   deletes every kept chat -> {deleted}
//                             (also /v1/chats, lib/api.mjs: list and delete, any account, no plan needed)
//   GET  /api/status                                          -> {config, ledger}
//   Your data, Bearer session (signed in on the site):
//   GET  /api/account/export                     -> everything readable we hold, as JSON
//   POST /api/account/delete  {confirm: email}   cancels the plan now, deletes everything -> {deleted}
//   /v1/* (lib/api.mjs), Bearer session, plan or API key: the account's book, for every account;
//                             making documents needs Professional (402 otherwise).
// handle.web(Request) serves the remote MCP server: /mcp, /oauth/*, /.well-known/oauth-*.
// handle.schedule() delivers what's due for every paying account (daily, from EventBridge), and
// deletes what only Professional makes (documents' list, approvals, deliveries) 90 days after a
// plan ends. The records, entries and settings stay while the account exists.
import { createHash, createPublicKey, randomBytes, randomInt, sign as edSign, timingSafeEqual } from "node:crypto";
import { rawPublicKey, readToken, signToken } from "../lib/tokens.mjs";
import { t } from "../lib/i18n.mjs";
import { records } from "./records.mjs";
import { timestamp } from "../site/tsa.js";
import { seal } from "../site/seal.js";
import { ApiError, api as bookApi } from "../lib/api.mjs";
import { EMAIL } from "../lib/book.mjs";
import { oauth } from "./oauth.mjs";
import { googleVerifier } from "./google.mjs";
import { mcpResponse } from "./mcp.mjs";
import { offer } from "./offer.mjs";

const DAY = 864e5;
const SESSION_DAYS = 90;
const PLAN_GRACE = 3 * DAY;
const LIVE = ["active", "trialing", "past_due"];
// Professional is the plan sold; solo and team are kept for anyone who subscribed before it.
const PLANS = ["pro", "solo", "team"];
const MAX_LINK = 200_000; // bytes of ciphertext
const KEEP_AFTER_PLAN = 90 * DAY; // the privacy page: Professional's documents, approvals and deliveries go 90 days after it ends

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
// What a request's own bytes can cause (malformed JSON or % escapes, a date or number out of
// range, nesting too deep) is the caller's mistake: 400, not 500.
const statusOf = (e) => (e instanceof HttpError ? e.status : e instanceof SyntaxError || e instanceof URIError || e instanceof RangeError ? 400 : 500);
const bad = (m) => new HttpError(400, m);
const sha = (s) => createHash("sha256").update(s).digest("hex");

export function api(deps) {
  const { store, mail, stripe, blobs, now = () => Date.now(), key, alertTo, site = "https://workstub.dev", timestampOf = (hash) => timestamp(hash), googleClientId, googleJwks } = deps;
  const pub = createPublicKey(key); // tokens are checked against the key this server signs with
  const sign = (p) => signToken(p, key);
  const read = (t, kind) => readToken(t, kind, now(), pub);

  // At most `limit` events per `windowMs` for one key; counts expire on their own.
  async function limit(name, max, windowMs) {
    const slot = Math.floor(now() / windowMs);
    const n = await store.incr(`rate#${name}#${slot}`, Math.ceil(((slot + 1) * windowMs) / 1000) + 60);
    if (n > max) throw new HttpError(429, "Too many attempts. Try again later.");
  }

  // kind "session" also takes the helper's and MCP clients' access tokens ("mcp"): the same person.
  function bearer(headers, kind) {
    const m = /^Bearer (.+)$/.exec(headers.authorization || "");
    const t = m && (read(m[1], kind) || (kind === "session" ? read(m[1], "mcp") : null));
    if (!t) throw new HttpError(401, kind === "plan" ? "This needs Workstub Professional." : "Sign in first: ask your agent to sign Workstub in.");
    return t;
  }

  async function login({ email }, ip) {
    email = String(email || "").trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad("Enter a valid email address.");
    await limit(`login#${sha(email)}`, 5, 3600e3);
    await limit(`login-ip#${ip}`, 20, 3600e3);
    await limit("login-all", 600, 3600e3); // bounds email sent if the per-address limit is dodged
    const code = String(randomInt(0, 1e6)).padStart(6, "0");
    await store.put(`code#${sha(email)}`, { code: sha(code), id: randomBytes(8).toString("hex") }, Math.floor(now() / 1000) + 900);
    await mail(email, "Your Workstub sign-in code", `Your code is ${code}\n\nIt works for 15 minutes. If you didn't ask for it, ignore this email.\n\nWorkstub · workstub.dev`);
    return { sent: true };
  }

  // Each guess is counted before it is compared, atomically (store.incr), so parallel guesses
  // can't all be checked against the same count: at most 5 per code, then the code is gone. The
  // right code is taken in one step, so it signs in once. Guesses are also limited per address.
  async function verifyCode({ email, code }, ip = "?") {
    email = String(email || "").trim().toLowerCase();
    await limit(`verify-ip#${ip}`, 30, 3600e3);
    await limit("verify-all", 20_000, 3600e3); // far above real use; bounds a spread-out attack
    const k = `code#${sha(email)}`;
    const rec = await store.get(k);
    if (!rec) throw bad("That code has expired. Ask for a new one.");
    const tries = await store.incr(`code-try#${sha(email)}#${rec.id || rec.code}`, rec.expires || Math.floor(now() / 1000) + 900);
    if (tries > 5) { await store.del(k); throw bad("Too many wrong codes. Ask for a new one."); }
    const given = Buffer.from(sha(String(code || "").trim()));
    if (!timingSafeEqual(given, Buffer.from(rec.code))) throw bad("That code isn't right.");
    const taken = await store.take(k);
    if (!taken || taken.code !== rec.code) throw bad("That code has expired. Ask for a new one.");
    return { session: sign({ kind: "session", email, iat: now(), exp: now() + SESSION_DAYS * DAY }) };
  }

  // Signed in by Google: the same session as an emailed code, for the email Google verified.
  const verifyGoogle = googleVerifier({ clientId: googleClientId, jwks: googleJwks, now });
  async function googleLogin({ credential }, ip) {
    await limit(`login-ip#${ip}`, 20, 3600e3);
    const email = await verifyGoogle(credential);
    if (!email || !EMAIL.test(email)) throw bad("Google sign-in didn't work. Try again, or sign in with your email.");
    await limit(`login#${sha(email)}`, 5, 3600e3);
    return { email, session: sign({ kind: "session", email, iat: now(), exp: now() + SESSION_DAYS * DAY }) };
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
    return { email, plan: sub.plan, seats: sub.seats, until, end: sub.periodEnd, trial: sub.status === "trialing", token: sign({ kind: "plan", email, plan: sub.plan, seats: sub.seats, trial: sub.status === "trialing" || undefined, end: sub.periodEnd, iat: now(), exp: until }) };
  }

  async function checkout(headers, { plan: p = "pro" }) {
    const { email } = bearer(headers, "session");
    if (p !== "pro") throw bad("Unknown plan.");
    if (await subscriptionOf(email)) throw bad("You already have Workstub Professional. Manage it on your account page.");
    return { url: await checkoutUrl(email) };
  }
  // Workstub Professional, US$19 a month from the first day (no trial).
  const checkoutUrl = (email) => stripe.checkout({ email, lookupKey: "pro_month", seats: 1, success: `${site}/account?paid=1`, cancel: `${site}/account` });

  // The helper's sign-in: an access token from the MCP sign-in, swapped once for a session.
  async function oauthLogin(headers) {
    const m = /^Bearer (.+)$/.exec(headers.authorization || "");
    const t = m && read(m[1], "mcp");
    if (!t) throw new HttpError(401, "Sign in again.");
    await notDeleted(t);
    return { email: t.email, session: sign({ kind: "session", email: t.email, iat: now(), exp: now() + SESSION_DAYS * DAY }) };
  }

  async function portal(headers) {
    const { email } = bearer(headers, "session");
    const url = await stripe.portal(email, `${site}/account`);
    if (!url) throw bad("No plan to manage yet.");
    return { url };
  }

  // A stamp: Workstub's signature that a record root (and optionally a document hash, such as
  // an invoice's) existed at this time. Nothing else about the work is sent or kept.
  async function stamp(headers, { root, doc, count }) {
    const p = bearer(headers, "plan");
    const hex64 = (x) => /^[0-9a-f]{64}$/.test(String(x));
    if (!hex64(root)) throw bad("root must be a sha256 hex digest.");
    if (doc !== undefined && !hex64(doc)) throw bad("doc must be a sha256 hex digest.");
    await limit(`stamp#${sha(p.email)}`, 500, DAY);
    return { receipt: sign({ kind: "stamp", root, doc, n: Math.max(0, Number(count) | 0), t: new Date(now()).toISOString() }) };
  }


  // A delivery goes to the paying account's own address, or to one client address with the account
  // copied and set as the reply-to, so the contractor sees everything sent in their name. It needs
  // attachments and is limited per day, so it is no use for mailing strangers. Nothing is kept.
  async function deliverMail(headers, { subject, text, attachments = [], to }) {
    const p = bearer(headers, "plan");
    if (typeof subject !== "string" || !subject.trim() || subject.length > 200) throw bad("subject is required.");
    if (typeof text !== "string" || text.length > 20_000) throw bad("text is required.");
    if (!Array.isArray(attachments) || attachments.length > 6) throw bad("At most 6 attachments.");
    let size = 0;
    for (const a of attachments) {
      if (!/^[\w.-]{1,100}\.(pdf|xlsx|html|csv|md)$/.test(a?.name || "")) throw bad("Attachments must be .pdf, .xlsx, .html, .csv or .md files.");
      if (typeof a.data !== "string" || !/^[A-Za-z0-9+/=]+$/.test(a.data)) throw bad("Attachment data must be base64.");
      size += a.data.length;
    }
    if (size > 4_000_000) throw new HttpError(413, "This delivery is too large to email.");
    const clean = subject.replace(/[\r\n]+/g, " ").trim();
    if (to !== undefined) {
      to = String(to).trim().toLowerCase();
      if (!EMAIL.test(to)) throw bad("The client's email address isn't valid.");
      if (!attachments.length) throw bad("A delivery to a client needs its documents attached.");
      if (to !== p.email) {
        await limit(`deliver#${sha(p.email)}`, 30, DAY);
        await limit(`deliver-to#${sha(p.email)}#${sha(to)}`, 6, DAY);
        await mail(to, clean, text, attachments, { cc: p.email, replyTo: p.email });
        return { sent: true, to, cc: p.email };
      }
    }
    await limit(`deliver#${sha(p.email)}`, 30, DAY);
    await mail(p.email, clean, text, attachments);
    return { sent: true, to: p.email };
  }

  const rec = records({ store, blobs, mail, now, sign: (p) => sign(p), signBytes: (m) => edSign(null, m, key).toString("base64url"), stamp: timestampOf, bad, HttpError, site });

  // A client's link to approve documents. Anyone holding it may use it (it went to the client's
  // address); each link is limited, questions more so. Refusals are in the client's language.
  async function approval({ token, action, by, message }) {
    const p = read(token, "approve");
    if (!p) {
      const old = readToken(token, "approve", 0, pub); // signed by us, but past its time
      let hint; try { hint = JSON.parse(Buffer.from(String(token).split(".")[0], "base64url")).locale; } catch {}
      throw bad(old ? t(old.locale, "approve.expired", { from: old.from || t(old.locale, "yourContractor") }) : t(hint || "en-CA", "approve.invalid"));
    }
    await limit(`approval#${sha(token)}`, 30, 3600e3);
    if (action === "question") await limit(`approval-q#${sha(token)}`, 5, DAY);
    return rec.approval(p, { action, by, message });
  }
  // Any signed-in account, free or Professional: a session, plan or MCP access token.
  const member = async (headers) => {
    const m = /^Bearer (.+)$/.exec(headers.authorization || "");
    const p = m && (read(m[1], "session") || read(m[1], "plan") || read(m[1], "mcp"));
    if (!p) throw new HttpError(401, "Sign in first: ask your agent to sign Workstub in.");
    await limit(`records#${sha(p.email)}`, 2000, DAY);
    await notDeleted(p);
    return p.email;
  };
  // Professional only (keeping chats): a plan token, or any account token with a live plan.
  const pro = async (headers) => {
    const m = /^Bearer (.+)$/.exec(headers.authorization || "");
    if (m && read(m[1], "plan")) { const p = read(m[1], "plan"); await limit(`records#${sha(p.email)}`, 2000, DAY); await notDeleted(p); return p.email; }
    const email = await member(headers);
    if (!(await subscriptionOf(email))) throw new HttpError(402, "Keeping chats comes with Workstub Professional.");
    return email;
  };
  // A deleted account's computers and MCP clients may still hold a token; it must not bring the data back.
  const deletedSince = async (email, at) => { const gone = await store.get(`deleted#${sha(email)}`); return !!gone && !(at > gone.at); };
  async function notDeleted({ email, iat }) {
    if (await deletedSince(email, iat)) throw new HttpError(401, "This account was deleted. Sign in again: ask your agent to sign Workstub in.");
  }

  // API keys, for scripts and the MCP server: "wsk_<id>_<secret>". Made and removed while signed
  // in on the site; the secret is shown once and only its hash is kept. Any account may have them.
  const KEY = /^wsk_([0-9a-f]{12})_([\w-]{32,64})$/;
  async function keyOwner(token) {
    const m = KEY.exec(token);
    const k = m && (await store.get(`apikey#${m[1]}`));
    if (!k || !timingSafeEqual(Buffer.from(sha(m[2])), Buffer.from(k.hash))) throw new HttpError(401, "This API key isn't valid. Make one at workstub.dev/account");
    return k.email;
  }
  const apiUser = async (headers) => {
    const t = /^Bearer (wsk_.+)$/.exec(headers.authorization || "");
    if (!t) return member(headers);
    const email = await keyOwner(t[1]);
    await limit(`records#${sha(email)}`, 2000, DAY);
    return email;
  };
  async function keys(headers) {
    const { email } = bearer(headers, "session");
    const a = (await store.get(`keys#${sha(email)}`)) || { ids: [] };
    const list = [];
    for (const id of a.ids) { const k = await store.get(`apikey#${id}`); if (k) list.push({ id, name: k.name, created: k.created }); }
    return { email, a, list };
  }
  async function makeKey(headers, { name }) {
    const { email, a, list } = await keys(headers);
    if (list.length >= 10) throw bad("You have 10 keys already. Delete one first.");
    name = String(name || "API key").trim().slice(0, 60) || "API key";
    const id = randomBytes(6).toString("hex"), secret = randomBytes(32).toString("base64url");
    const created = new Date(now()).toISOString();
    await store.put(`apikey#${id}`, { email, hash: sha(secret), name, created });
    await store.put(`keys#${sha(email)}`, { ids: [...list.map((k) => k.id), id] });
    return { id, name, created, key: `wsk_${id}_${secret}` };
  }
  async function dropKey(headers, id) {
    const { email, list } = await keys(headers);
    if (!list.some((k) => k.id === id)) throw new HttpError(404, "No such key.");
    await store.del(`apikey#${id}`);
    await store.put(`keys#${sha(email)}`, { ids: list.map((k) => k.id).filter((x) => x !== id) });
    return { deleted: id };
  }

  // Everything Workstub holds for an account, deleted: what records.mjs keeps and the API keys.
  // Not here: the account's Stripe customer and subscriptions (Stripe's records of billing),
  // and OAuth
  // refresh tokens (kept by hash only; they stop working without a plan and expire in 90 days).
  async function forget(email) {
    const a = (await store.get(`keys#${sha(email)}`)) || { ids: [] };
    for (const id of a.ids) await store.del(`apikey#${id}`);
    await store.del(`keys#${sha(email)}`);
    return { ...(await rec.forget(email)), keys: a.ids.length };
  }

  async function exportAccount(headers) {
    const { email } = bearer(headers, "session");
    await limit(`account#${sha(email)}`, 20, DAY);
    const { list } = await keys(headers);
    return { exported: new Date(now()).toISOString(), email, ...(await rec.exportAll(email)), apiKeys: list.map(({ name, created }) => ({ name, created })) };
  }

  // Deleting an account, by its owner: the plan ends now (no refund is made here), then
  // everything goes, as it would 90 days after a plan ends.
  async function deleteAccount(headers, { confirm }) {
    const { email } = bearer(headers, "session");
    await limit(`account#${sha(email)}`, 20, DAY);
    if (String(confirm || "").trim().toLowerCase() !== email) throw bad("Type your email address to confirm.");
    const subs = (await stripe.subscriptionsFor(email)).filter((s) => PLANS.includes(s.plan));
    for (const s of subs) if (LIVE.includes(s.status)) await stripe.cancelSubscription(s.id);
    // Plan tokens already given out stay valid until their period's end; until then, refuse them.
    // Always, even with no subscription on file: a token's lifetime is at most a period plus grace.
    const until = Math.max(now() + 40 * DAY, ...subs.map((s) => s.periodEnd + PLAN_GRACE));
    await store.put(`deleted#${sha(email)}`, { at: now() }, Math.ceil(until / 1000));
    const n = await forget(email);
    console.log(`${sha(email).slice(0, 8)} deleted by its owner: ${n.records} records, ${n.keys} keys`);
    return { deleted: true };
  }

  // The API (lib/api.mjs) on the account's book, for every account, in the account's time zone.
  // Making documents needs Professional. They carry the proof (Workstub's signature and an
  // independent timestamp), and can be emailed (send: to the account, or the client's copy), at
  // most 50 a day per account.
  async function v1(method, path, query, headers, body) {
    return onBook(await apiUser(headers), method, path, query, body);
  }
  async function onBook(email, method, path, query = {}, body = {}) {
    const book = rec.book(email);
    const tz = (await book.read()).settings.tz;
    const send = async (m) => { await limit(`send#${sha(email)}`, 50, DAY); return rec.sendDocuments(email, m); };
    // Without Professional: what this work comes to, and the link to upgrade (server/offer.mjs).
    const gate = async (summary) => { if (!(await subscriptionOf(email))) throw new ApiError(402, offer(summary, await checkoutUrl(email))); };
    const call = bookApi(book, { now: () => new Date(now()), proof: true, seal: (data) => seal(data, (m) => edSign(null, m, key).toString("base64url"), timestampOf), send, gate });
    const out = await rec.inZone(tz, () => call(method, path, query, body));
    if (out.status !== 200) throw new HttpError(out.status, out.body.error);
    return out.body;
  }

  // The remote MCP server and its browser sign-in (server/oauth.mjs, server/mcp.mjs), on web
  // Requests and Responses: GET/POST /mcp, /oauth/*, /.well-known/oauth-*.
  const auth = oauth({ store, now, site, sign, read, login, verifyCode, googleLogin, googleClientId, deletedSince, limit });
  async function web(req, ip = "?") {
    try {
      if (new URL(req.url).pathname !== "/mcp") return (await auth.handle(req, ip)) || new Response("Not found", { status: 404 });
      const { email, iat, deny } = auth.user(req);
      if (deny) return deny;
      await notDeleted({ email, iat });
      return await mcpResponse(req, async (method, path, query, body) => {
        await limit(`records#${sha(email)}`, 2000, DAY);
        return onBook(email, method, path, query, body);
      });
    } catch (e) {
      const status = statusOf(e);
      if (status === 500) console.error(e);
      return new Response(JSON.stringify({ error: status === 500 ? "Something went wrong on our side." : e instanceof HttpError ? e.message : "That request isn't valid." }), { status, headers: { "Content-Type": "application/json" } });
    }
  }

  async function handle({ method, path, query = {}, headers = {}, body = {}, ip = "?" }) {
    if (path.startsWith("/v1/")) return v1(method, path, query, headers, body);
    const apikey = /^\/api\/apikeys\/([0-9a-f]{12})$/.exec(path);
    if (method === "GET" && path === "/api/apikeys") return { keys: (await keys(headers)).list };
    if (method === "POST" && path === "/api/apikeys") return makeKey(headers, body);
    if (method === "DELETE" && apikey) return dropKey(headers, apikey[1]);
    if (method === "POST" && path === "/api/sync/config") return rec.saveConfig(await member(headers), body);
    if (method === "GET" && path === "/api/sync/config") return rec.getConfig(await member(headers));
    if (method === "POST" && path === "/api/sync/key") { const email = await member(headers); await limit(`keyreset#${sha(email)}`, 5, DAY); return rec.resetKey(email, body); }
    if (method === "POST" && path === "/api/sync/session") return rec.saveSession(await member(headers), body);
    if (method === "GET" && path === "/api/status") return rec.status(await member(headers));
    if (method === "POST" && path === "/api/sync/chat") return rec.saveChat(await pro(headers), body);
    if (method === "DELETE" && path === "/api/sync/chats") return rec.deleteChats(await member(headers));
    if (method === "POST" && path === "/api/approval") return approval(body);
    if (method === "POST" && path === "/api/login") return login(body, ip);
    if (method === "POST" && path === "/api/login/verify") return verifyCode(body, ip);
    if (method === "POST" && path === "/api/login/oauth") return oauthLogin(headers);
    if (method === "POST" && path === "/api/login/google") return { session: (await googleLogin(body, ip)).session };
    if (method === "GET" && path === "/api/config") return { googleClientId: googleClientId || null };
    if (method === "GET" && path === "/api/plan") return plan(headers);
    if (method === "POST" && path === "/api/checkout") return checkout(headers, body);
    if (method === "POST" && path === "/api/portal") return portal(headers);
    if (method === "GET" && path === "/api/account/export") return exportAccount(headers);
    if (method === "POST" && path === "/api/account/delete") return deleteAccount(headers, body);
    if (method === "POST" && path === "/api/stamp") return stamp(headers, body);
    if (method === "POST" && path === "/api/deliver") return deliverMail(headers, body);
    if (method === "GET" && path === "/api/keys") return { ed25519: rawPublicKey(key) };
    throw new HttpError(404, "Not found.");
  }

  // Every account with settings and a live plan gets what's due; one whose plan ended 90 days
  // ago loses what only Professional made (its records stay while the account exists). One failing account doesn't stop the others; it is tried again on the next
  // run, and the owner (alertTo) is emailed what failed, with no customer's address or data.
  handle.schedule = async (log = console.log) => {
    let done = 0, failed = 0, deleted = 0;
    const failures = [];
    for (const email of await rec.accounts()) {
      const h = sha(email).slice(0, 8);
      try {
        const live = !!(await subscriptionOf(email));
        if (await rec.lapse(email, live) >= KEEP_AFTER_PLAN) {
          const n = await rec.dropProfessional(email);
          if (n.documents || n.deliveries) { log(`${h} 90 days after its plan ended: deleted ${n.documents} documents' list entries and ${n.deliveries} deliveries`); deleted++; }
        }
        if (!live) continue;
        await rec.deliver(email, (m) => log(`${h} ${m}`));
        done++;
      } catch (e) {
        failed++;
        failures.push(`${h}: ${String(e?.message || e).replace(/[^\s@<>"']+@[^\s@<>"']+/g, "<address>").slice(0, 300)}`);
        console.error(`daily run failed for ${h}:`, e);
      }
    }
    // Not caught: if the alert can't be sent, the run fails and the Lambda's error alarm fires.
    if (failures.length && alertTo) await mail(alertTo, `Workstub daily run: ${failed} account${failed === 1 ? "" : "s"} failed`, `${done} delivered, ${deleted} deleted, ${failed} failed:\n\n${failures.join("\n")}\n\nThe failed accounts are tried again on the next run. Details are in the workstub-api logs.\n`);
    return { done, failed, deleted };
  };
  handle.web = web;
  return handle;
}

export const isWeb = (path) => path === "/mcp" || path.startsWith("/oauth/") || path.startsWith("/.well-known/oauth-");

// The node:http glue used by dev.mjs and lambda.mjs: parse, call, answer JSON with CORS for the site.
export async function respond(handle, { method, url, headers, rawBody, ip }, site) {
  const cors = { "Access-Control-Allow-Origin": site, "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS", Vary: "Origin" };
  if (method === "OPTIONS") return { status: 204, headers: cors, body: "" };
  let body = {};
  try {
    if (rawBody && rawBody.length) body = JSON.parse(rawBody);
    if (rawBody && rawBody.length > 5_000_000) throw new HttpError(413, "Too large.");
    const u = new URL(url, "http://x");
    const out = await handle({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers, body, ip });
    return { status: 200, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(out) };
  } catch (e) {
    const status = statusOf(e);
    if (status === 500) console.error(e);
    return { status, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ error: status === 500 ? "Something went wrong on our side." : e instanceof HttpError ? e.message : "That request isn't valid." }) };
  }
}
