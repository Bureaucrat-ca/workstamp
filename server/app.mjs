// The Workstub API. One handler shared by the local server (server/dev.mjs) and AWS Lambda
// (server/lambda.mjs). Everything outside (storage, email, Stripe, clock, key) comes in through
// `deps`, so tests swap in fakes and nothing here reaches the network on its own.
//
// Stripe is the only record of who pays: subscriptions carry the account email in their
// metadata, and the plan token the CLI keeps is re-derived from Stripe on each refresh.
//
// Routes (JSON in, JSON out):
//   POST /api/login           {email}            emails a 6-digit code
//   POST /api/login/verify    {email, code}      -> {session}   a site session (see `Who may do what` below)
//   POST /api/login/google    {credential}       -> {session}   (a Google ID token, server/google.mjs)
//   POST /api/logout          Bearer session, {everywhere?}  this session stops working; everywhere
//                             (site session): every token made until now, and every MCP connection
//   GET  /api/connections     Bearer site session -> {connections: [{id, name, host, since, used}]}
//   DELETE /api/connections/<id>                  removes an MCP connection: it stops at once
//   GET  /api/config                             -> {googleClientId}   for the site's Google button
//   GET  /api/plan            Bearer session     -> {plan, seats, until, token, computers}
//   POST /api/login/oauth     Bearer mcp (scope device) -> {session}   the plugin's helper signs a computer in
//                             through the MCP sign-in (browser), then keeps a device session
//   POST /api/token/mcp       Bearer device session -> {access_token, token_type, scope: "mcp", expires_in}
//                             an hour on /mcp for this computer's agent (no second sign-in)
//   POST /api/checkout        Bearer session, {plan: "pro"} -> {url}   (charged from day one; no trial)
//   POST /api/portal          Bearer session     -> {url}
//   POST /api/stamp           Bearer plan, {root, doc, count} -> {receipt}
//   POST /api/deliver         Bearer plan (live), {attachments:[{name, data}]}   Workstub's own words
//                             emails a delivery (timesheet, report, invoice) to the account's own
//                             address, never anyone else's
//   GET  /api/keys                                -> {ed25519}
//   The account's records (server/records.mjs), free and Professional alike, Bearer session or plan:
//   keyfp: the fingerprint of the sending computer's own record key (each computer has its own).
//   POST /api/sync/config     {config, device, keyfp}        settings shared by your computers
//                             -> {config, resend?}: resend, send every session again
//   GET  /api/sync/config                                    -> {config, keyfp: null, oldKeys: [], documents, deletedChats}
//   POST /api/sync/key        {device, keyfp}                this computer's new record key:
//                             deletes the records and chats it sent with its old one -> {keyfp, deleted}
//   POST /api/sync/session    {device, keyfp, session: {id, head, count, last}, blob, entries}  -> {receipt}
//                             or {older: true}: the account has a newer copy, nothing changed
//   POST /api/sync/chat       {device, keyfp, session, blob}  a session's chat, encrypted (keepChats on;
//                             Bearer plan: Professional only)
//                             a chat deleted by its owner isn't kept again -> {kept} or {deleted}
//   GET  /api/sync/session/<session>                         -> {session, blob}: the record as sent, encrypted
//   GET  /api/sync/chat/<session>                            -> {session, blob}: the kept chat, encrypted
//                             (read back by workstub session and workstub chat; 404 if there is none)
//   DELETE /api/sync/chats                                   deletes every kept chat -> {deleted}
//                             (also /v1/chats, lib/api.mjs: list and delete, any account, no plan needed)
//   GET  /api/status                                          -> {config, ledger}
//   Your data, Bearer site session (signed in on the site; deleting: within 10 minutes):
//   GET  /api/account/export                     -> everything readable we hold, as JSON
//   POST /api/account/delete  {confirm: email}   cancels the plan now, deletes everything -> {deleted}
//   /v1/* (lib/api.mjs), Bearer session, plan or API key (not MCP tokens): the account's book, for every account;
//                             making documents needs Professional (402 otherwise). Changing payment
//                             details (POST, PATCH, DELETE /v1/payment) needs the site session,
//                             signed in within 5 minutes (else 401, reauth: true); other tokens
//                             can read them (masked), not change them (403). The MCP server's
//                             tools change them with its own sign-in.
//   POST /v1/problems         {what, details?}   a problem report to the owner (server/pings.mjs), signed in,
//                             5 an hour; the app, scripts and the agent's report_problem tool
//   POST /api/stripe/webhook  Stripe's events, signed (server/stripe-events.mjs) -> {received}
// The owner is pinged (server/pings.mjs) on a first sign-in, a new computer, Stripe's events and
// once a day; handle.flush(ms) waits for pings still being published.
// handle.web(Request) serves the remote MCP server: /mcp, /oauth/*, /.well-known/oauth-*.
// handle.schedule() delivers what's due for every paying account (daily, from EventBridge), and
// deletes what only Professional makes (documents' list, deliveries) 90 days after a plan ends. The records, entries and settings stay while the account exists.
import { createHash, createPublicKey, randomBytes, randomInt, sign as edSign, timingSafeEqual } from "node:crypto";
import { rawPublicKey, readToken, signToken } from "../lib/tokens.mjs";
import { records } from "./records.mjs";
import { timestamp } from "../site/tsa.js";
import { seal } from "../site/seal.js";
import { ApiError, api as bookApi } from "../lib/api.mjs";
import { EMAIL } from "../lib/book.mjs";
import { oauth } from "./oauth.mjs";
import { googleVerifier } from "./google.mjs";
import { mcpResponse } from "./mcp.mjs";
import { offer } from "./offer.mjs";
import { pings } from "./pings.mjs";
import { stripeWebhook } from "./stripe-events.mjs";

const DAY = 864e5;
const SESSION_DAYS = 90;
const PLAN_GRACE = 3 * DAY;
const LIVE = ["active", "trialing", "past_due"];
// Professional is the plan sold; solo and team are kept for anyone who subscribed before it.
const PLANS = ["pro", "solo", "team"];
const MAX_LINK = 200_000; // bytes of ciphertext
const KEEP_AFTER_PLAN = 90 * DAY; // the privacy page: Professional's documents and deliveries go 90 days after it ends

export class HttpError extends Error {
  // extra: more fields for the answer, like { signIn: true } (the site asks to sign in again).
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
// What a request's own bytes can cause (malformed JSON or % escapes, a date or number out of
// range, nesting too deep) is the caller's mistake: 400, not 500.
const statusOf = (e) => (e instanceof HttpError ? e.status : e instanceof SyntaxError || e instanceof URIError || e instanceof RangeError ? 400 : 500);
const bad = (m) => new HttpError(400, m);
// Logs keep no one's address: errors (Stripe's, SES's, ours) can carry them.
export const redact = (x) => String(x instanceof Error ? x.stack || x.message : x).replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[^\s@<>"'(),;:]+/g, "<address>");
const logError = (...a) => console.error(...a.map(redact));
const sha = (s) => createHash("sha256").update(s).digest("hex");

// The pings and the Stripe webhook, from deps: publish (the alerts topic's publisher; none: dropped),
// metric (an EMF line out), stripeWebhookSecret.
function pingsOf(deps, { store, now, limit }) {
  const p = pings({ publish: deps.publish || (async () => {}), metric: deps.metric, store, now, limit, HttpError, log: logError });
  const webhook = stripeWebhook({ secret: deps.stripeWebhookSecret, store, now, pings: p, log: logError });
  return { ...p, webhook };
}

export function api(deps) {
  const { store, mail, stripe, blobs, now = () => Date.now(), key, authKey, authKid = "a1", authSince = 0, alertTo, site = "https://workstub.dev", timestampOf = (hash) => timestamp(hash), googleClientId, googleJwks, paymentKeys = null } = deps;
  // Two keys (docs/keys.md). key: documents' proofs and receipts (anyone checks them with the
  // public key at workstub.dev/verify; seal.js PROOF_KEYS). authKey: sign-in tokens (sessions,
  // plan, MCP, links), checked only here; they name it (kid). Without authKey, as before: sign-in
  // tokens are signed with `key` and carry no kid. With it, such tokens still count only if made
  // before authSince and ending within 400 days of it (the longest a plan token lives).
  const pub = createPublicKey(key);
  const authPub = authKey ? createPublicKey(authKey) : null;
  const sign = (p) => (authKey ? signToken({ ...p, kid: authKid }, authKey) : signToken(p, key));
  const signProof = (p) => signToken(p, key);
  const kidOf = (t) => { try { return JSON.parse(Buffer.from(String(t).split(".")[0], "base64url")).kid; } catch { return undefined; } };
  const readAt = (t, kind, at) => {
    const kid = kidOf(t);
    if (kid !== undefined) return authPub && kid === authKid ? readToken(t, kind, at, authPub) : null;
    const p = readToken(t, kind, at, pub);
    if (p && authKey && !(p.iat < authSince && (p.exp ?? Infinity) < authSince + 400 * DAY)) return null;
    return p;
  };
  const read = (t, kind) => readAt(t, kind, now());
  // Pings to the owner (server/pings.mjs) and Stripe's webhook (server/stripe-events.mjs).
  const ping = pingsOf(deps, { store, now, limit: (...a) => limit(...a) });

  // At most `limit` events per `windowMs` for one key; counts expire on their own.
  async function count(name, windowMs) {
    const slot = Math.floor(now() / windowMs);
    return store.incr(`rate#${name}#${slot}`, Math.ceil(((slot + 1) * windowMs) / 1000) + 60);
  }
  // A day's limit says when it ends (days are UTC); others say to try later.
  async function limit(name, max, windowMs) {
    if ((await count(name, windowMs)) > max) throw new HttpError(429, windowMs === DAY ? "Your account's requests for today are used up until 00:00 UTC." : "Too many attempts. Try again later.");
  }
  // The network an address is in (IPv4 /24, IPv6 /48): one machine rarely has only one address.
  const netOf = (ip) => (ip.includes(":") ? ip.split(":").slice(0, 3).join(":") + "::/48" : ip.split(".").slice(0, 3).join(".") + ".0/24");
  // Codes emailed in all: the owner is told when an hour passes ALERT_AT (once that hour), and
  // only past CAP (far above real use, a bound on cost) does anyone get refused.
  const ALERT_AT = 600, CAP = 10_000;
  async function mailBudget() {
    const n = await count("login-all", 3600e3);
    if (n === ALERT_AT + 1) {
      console.error(`ALARM: more than ${ALERT_AT} sign-in codes emailed this hour`);
      if (alertTo) await mail(alertTo, "Workstub: many sign-in codes this hour", `More than ${ALERT_AT} sign-in codes were emailed in the last hour. Sign-ins keep working until ${CAP}. Look at the workstub-api logs for where they come from.\n`).catch(() => {});
    }
    if (n > CAP) throw new HttpError(429, "Too many attempts. Try again later.");
  }

  // Who may do what. Tokens (all signed by this server, lib/tokens.mjs):
  //   session, scope "site": signed in on workstub.dev (emailed code or Google). The only token for
  //     API keys, export, deleting the account, billing, MCP connections and signing out everywhere.
  //   session, scope "device" (or no scope: sessions from before scopes): a computer signed in by
  //     the plugin's helper (POST /api/login/oauth). Sync, the plan, /v1.
  //   plan: Professional, from /api/plan; like a session for sync and /v1, and for stamps and deliveries.
  //   mcp: OAuth access tokens (server/oauth.mjs), and a device session's own (POST /api/token/mcp,
  //     with sid). Scope "mcp": only /mcp. Scope "device": only
  //     POST /api/login/oauth, swapped once for a device session.
  // auth: when the person last proved who they are (a code or Google); deleting the account and
  // starting over with a new record key need that within FRESH_MS.
  const FRESH_MS = 10 * 60e3;
  const tokenOf = (headers) => /^Bearer (.+)$/.exec(headers.authorization || "")?.[1];
  const SIGN_IN = "Sign in first: ask your agent to sign Workstub in.";
  const newSession = (email, scope, auth = now()) => sign({ kind: "session", scope, email, iat: now(), exp: now() + SESSION_DAYS * DAY, auth, jti: randomBytes(9).toString("base64url") });

  // A token still counts unless the account was deleted, or signed out everywhere, after it was
  // made, or it was signed out itself (its jti) or the session it came from (sid), or (MCP) its
  // connection was removed.
  async function live(p) {
    const [gone, auth] = await Promise.all([store.get(`deleted#${sha(p.email)}`), store.get(`auth#${sha(p.email)}`)]);
    if (gone && !(p.iat > gone.at)) throw new HttpError(401, "This account was deleted. Sign in again: ask your agent to sign Workstub in.", { signIn: true });
    if ((auth?.after && !(p.iat > auth.after)) || (p.jti && auth?.jtis?.[p.jti]) || (p.sid && auth?.jtis?.[p.sid])) throw new HttpError(401, "You were signed out. Sign in again.", { signIn: true });
    if (p.kind === "mcp" && p.grant && !(await store.get(`oauth-grant#${p.grant}`))) throw new HttpError(401, "This connection was removed. Connect again.");
    return p;
  }
  // Any session (site or device): /api/plan, signing out.
  async function bearer(headers, kind) {
    const t = read(tokenOf(headers), kind);
    if (!t) throw new HttpError(401, kind === "plan" ? "This needs Workstub Professional." : SIGN_IN);
    return live(t);
  }
  // Signed in on the site. fresh: within FRESH_MS of signing in.
  async function siteSession(headers, { fresh = false } = {}) {
    const p = read(tokenOf(headers), "session");
    if (!p) throw new HttpError(401, "Sign in at workstub.dev/account first.", { signIn: true });
    if (p.scope !== "site") throw new HttpError(403, "Do this on workstub.dev/account: sign in there.", { signIn: true });
    await live(p);
    if (fresh && !(now() - (p.auth ?? p.iat) <= FRESH_MS)) throw new HttpError(403, "To be sure it's you, sign in again, then do this within 10 minutes.", { signIn: true });
    return p;
  }

  async function login({ email }, ip) {
    email = String(email || "").trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad("Enter a valid email address.");
    await limit(`login#${sha(email)}`, 5, 3600e3);
    await limit(`login-ip#${ip}`, 20, 3600e3);
    await limit(`login-net#${netOf(ip)}`, 60, 3600e3);
    await mailBudget();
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
    await limit(`verify-net#${netOf(ip)}`, 100, 3600e3);
    await limit("verify-all", 20_000, 3600e3); // far above real use; bounds a spread-out attack
    const k = `code#${sha(email)}`;
    const rec = await store.get(k);
    if (!rec) throw bad("That code has expired. Ask for a new one.");
    const tries = await store.incr(`rate#code-try#${sha(email)}#${rec.id || rec.code}`, rec.expires || Math.floor(now() / 1000) + 900);
    if (tries > 5) { await store.del(k); throw bad("Too many wrong codes. Ask for a new one."); }
    const given = Buffer.from(sha(String(code || "").trim()));
    if (!timingSafeEqual(given, Buffer.from(rec.code))) throw bad("That code isn't right.");
    const taken = await store.take(k);
    if (!taken || taken.code !== rec.code) throw bad("That code has expired. Ask for a new one.");
    ping.signedIn(email, "emailed code");
    return { email, session: newSession(email, "site") };
  }

  // Signed in by Google: the same session as an emailed code, for the email Google verified.
  const verifyGoogle = googleVerifier({ clientId: googleClientId, jwks: googleJwks, now });
  // Its own limits: signing in with Google sends no email, so it doesn't use up the codes'.
  async function googleLogin({ credential }, ip) {
    await limit(`google-ip#${ip}`, 30, 3600e3);
    const email = await verifyGoogle(credential);
    if (!email || !EMAIL.test(email)) throw bad("Google sign-in didn't work. Try again, or sign in with your email.");
    await limit(`google#${sha(email)}`, 20, 3600e3);
    ping.signedIn(email, "Google");
    return { email, session: newSession(email, "site") };
  }

  async function subscriptionOf(email) {
    const subs = await stripe.subscriptionsFor(email);
    return subs.filter((s) => LIVE.includes(s.status) && PLANS.includes(s.plan)).sort((a, b) => b.periodEnd - a.periodEnd)[0] || null;
  }

  async function plan(headers) {
    const { email, auth, iat } = await bearer(headers, "session");
    const [sub, computers] = await Promise.all([subscriptionOf(email), rec.computers(email)]);
    if (!sub) return { email, plan: null, computers };
    const until = sub.periodEnd + PLAN_GRACE;
    return { email, computers, plan: sub.plan, seats: sub.seats, until, end: sub.periodEnd, trial: sub.status === "trialing", token: sign({ kind: "plan", auth: auth ?? iat, email, plan: sub.plan, seats: sub.seats, trial: sub.status === "trialing" || undefined, end: sub.periodEnd, iat: now(), exp: until }) };
  }

  async function checkout(headers, { plan: p = "pro" }) {
    const { email } = await siteSession(headers);
    if (p !== "pro") throw bad("Unknown plan.");
    if (await subscriptionOf(email)) throw bad("You already have Workstub Professional. Manage it on your account page.");
    return { url: await checkoutUrl(email) };
  }
  // Workstub Professional, US$19 a month from the first day (no trial).
  const checkoutUrl = (email) => stripe.checkout({ email, lookupKey: "pro_month", seats: 1, success: `${site}/account?paid=1`, cancel: `${site}/account` });

  // The helper's sign-in: an access token from the browser sign-in (scope "device"), swapped once
  // for a device session. Any other token is refused: helpers before 0.6.2 asked without a scope
  // (an MCP token), so they are told to update. Computers they signed in before keep working.
  async function oauthLogin(headers) {
    const t = read(tokenOf(headers), "mcp");
    if (!t) throw new HttpError(401, "Sign in again.");
    if (t.scope !== "device") throw new HttpError(403, "Update the Workstub plugin, then sign in again (workstub login). This sign-in is for the MCP server only.");
    await live(t);
    return { email: t.email, session: newSession(t.email, "device", t.auth ?? t.iat) };
  }

  // One sign-in (bin/workstub.mjs token, Claude Code's headersHelper): a computer's device session
  // trades for an MCP token of an hour, tied to that session (sid): signing the computer out,
  // signing out everywhere or deleting the account ends it. No connection (grant) is made: the
  // computer is the connection. Sessions from before scopes count as device sessions.
  const MCP_TOKEN_MS = 3600e3;
  async function mcpToken(headers) {
    const p = read(tokenOf(headers), "session");
    if (!p) throw new HttpError(401, SIGN_IN, { signIn: true });
    if (p.scope === "site") throw new HttpError(403, "This is for a computer signed in with workstub login.");
    await live(p);
    await limit(`records#${sha(p.email)}`, 2000, DAY);
    const iat = now(), exp = Math.min(iat + MCP_TOKEN_MS, p.exp); // never past its session: a signed-out jti is kept until then
    const access_token = sign({ kind: "mcp", scope: "mcp", email: p.email, sid: p.jti, auth: p.auth, iat, exp });
    return { access_token, token_type: "Bearer", scope: "mcp", expires_in: Math.floor((exp - iat) / 1000) };
  }

  async function portal(headers) {
    const { email } = await siteSession(headers);
    const url = await stripe.portal(email, `${site}/account`);
    if (!url) throw bad("No plan to manage yet.");
    return { url };
  }

  // A stamp: Workstub's signature that a record root (and optionally a document hash, such as
  // an invoice's) existed at this time. Nothing else about the work is sent or kept.
  async function stamp(headers, { root, doc, count }) {
    const p = await bearer(headers, "plan");
    if (!(await subscriptionOf(p.email))) throw new HttpError(402, "This needs Workstub Professional.");
    const hex64 = (x) => /^[0-9a-f]{64}$/.test(String(x));
    if (!hex64(root)) throw bad("root must be a sha256 hex digest.");
    if (doc !== undefined && !hex64(doc)) throw bad("doc must be a sha256 hex digest.");
    await limit(`stamp#${sha(p.email)}`, 500, DAY);
    return { receipt: signProof({ kind: "stamp", root, doc, n: Math.max(0, Number(count) | 0), t: new Date(now()).toISOString() }) };
  }


  // A delivery goes to the paying account's own address only: Workstub never writes to anyone
  // else for you. It needs a live plan and documents (.pdf, .xlsx, .csv, .md: nothing a mail
  // client renders as a page), and is limited per day. The words are Workstub's own, not the
  // caller's: no use for phishing. subject and text are accepted and ignored (older helpers send
  // them). Nothing is kept.
  async function deliverMail(headers, { attachments = [], to }) {
    const p = await bearer(headers, "plan");
    if (!(await subscriptionOf(p.email))) throw new HttpError(402, "This needs Workstub Professional.");
    if (to !== undefined && String(to).trim().toLowerCase() !== p.email) throw bad("Workstub emails documents to you only. Forward them to your client.");
    if (!Array.isArray(attachments) || !attachments.length || attachments.length > 6) throw bad("Attach 1 to 6 documents.");
    let size = 0;
    for (const a of attachments) {
      if (!/^[\w.-]{1,100}\.(pdf|xlsx|csv|md)$/.test(a?.name || "")) throw bad("Attachments must be .pdf, .xlsx, .csv or .md files.");
      if (typeof a.data !== "string" || !/^[A-Za-z0-9+/=]+$/.test(a.data)) throw bad("Attachment data must be base64.");
      size += a.data.length;
    }
    if (size > 4_000_000) throw new HttpError(413, "This delivery is too large to email.");
    const names = attachments.map((a) => a.name).join(", ");
    await limit(`deliver#${sha(p.email)}`, 30, DAY);
    await mail(p.email, `Workstub: ${names}`.slice(0, 200), `You sent these documents with Workstub:\n\n${attachments.map((a) => `- ${a.name}`).join("\n")}\n\nThey are attached.\n\nWorkstub · workstub.dev`, attachments);
    return { sent: true, to: p.email };
  }

  const rec = records({ store, blobs, mail, now, sign, signProof, signBytes: (m) => edSign(null, m, key).toString("base64url"), stamp: timestampOf, bad, HttpError, site, paymentKeys, onComputer: ping.computer });

  // Any signed-in account, free or Professional: a session (site or device) or plan token.
  // Returns the token's payload.
  // Sync (the helper's /api/sync calls) counts apart, with room for every session sent again (a
  // new record key, an import, two helper versions on one computer): it never locks the app, the
  // MCP server or the API for the day, nor they it.
  const SYNC_PER_DAY = 20_000;
  const member = async (headers, { sync = false } = {}) => {
    const tok = tokenOf(headers);
    const p = read(tok, "session") || read(tok, "plan");
    if (!p) throw new HttpError(401, SIGN_IN);
    await (sync ? limit(`sync#${sha(p.email)}`, SYNC_PER_DAY, DAY) : limit(`records#${sha(p.email)}`, 2000, DAY));
    return live(p);
  };
  // Professional only (keeping chats): a plan token, or any account token with a live plan.
  const pro = async (headers) => {
    const p = await member(headers, { sync: true });
    if (p.kind !== "plan" && !(await subscriptionOf(p.email))) throw new HttpError(402, "Keeping chats comes with Workstub Professional.");
    return p.email;
  };
  // A computer's own token: a device session or a plan token (not a site session), the only ones
  // that may register a new computer's key on the account (server/records.mjs: checkDevice).
  const isDevice = (p) => p.kind === "plan" || (p.kind === "session" && p.scope !== "site");
  const syncer = async (headers) => { const p = await member(headers, { sync: true }); return { email: p.email, device: isDevice(p) }; };
  // Whether an account was deleted since `at` (a token's or a grant's time), or signed out everywhere.
  async function revokedSince(email, at) {
    try { await live({ email, iat: at }); return false; } catch (e) { if (e instanceof HttpError) return true; throw e; }
  }

  // API keys, for scripts and the MCP server: "wsk_<id>_<secret>". Made and removed while signed
  // in on the site; the secret is shown once and only its hash is kept. Any account may have them.
  const KEY = /^wsk_([0-9a-f]{12})_([\w-]{32,64})$/;
  async function keyOwner(token) {
    const m = KEY.exec(token);
    const k = m && (await store.get(`apikey#${m[1]}`));
    if (!k || !timingSafeEqual(Buffer.from(sha(m[2])), Buffer.from(k.hash))) throw new HttpError(401, "This API key isn't valid. Make one at workstub.dev/account");
    // Deleting the account deletes its keys; a key made after by an old token must not count either.
    const gone = await store.get(`deleted#${sha(k.email)}`);
    if (gone && !(Date.parse(k.created) > gone.at)) throw new HttpError(401, "This API key isn't valid. Make one at workstub.dev/account");
    return k.email;
  }
  const apiUser = async (headers) => {
    const t = /^Bearer (wsk_.+)$/.exec(headers.authorization || "");
    if (!t) return (await member(headers)).email;
    const email = await keyOwner(t[1]);
    await limit(`records#${sha(email)}`, 2000, DAY);
    return email;
  };
  async function keys(headers) {
    const { email } = await siteSession(headers);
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
  // and OAuth refresh tokens (kept by hash only; their connections are deleted, so they stop working).
  async function forget(email) {
    const a = (await store.get(`keys#${sha(email)}`)) || { ids: [] };
    for (const id of a.ids) await store.del(`apikey#${id}`);
    await store.del(`keys#${sha(email)}`);
    await dropConnections(email);
    await store.del(`signup#${sha(email)}`);
    return { ...(await rec.forget(email)), keys: a.ids.length };
  }

  // Signing out. This token (site or device session) stops working now. everywhere: every token
  // made until now (sessions, plan tokens, MCP access tokens) stops, and every MCP connection is
  // removed; needs the site. API keys stay (delete them one by one).
  async function logout(headers, { everywhere } = {}) {
    const p = everywhere ? await siteSession(headers) : await bearer(headers, "session");
    const k = `auth#${sha(p.email)}`;
    const a = (await store.get(k)) || {};
    const jtis = Object.fromEntries(Object.entries(a.jtis || {}).filter(([, exp]) => exp > now()));
    if (everywhere) { a.after = now(); await dropConnections(p.email); }
    else if (p.jti) jtis[p.jti] = p.exp;
    // Kept as long as any token it refuses could still be used (plan tokens: up to a year and a bit).
    await store.put(k, { after: a.after, jtis }, Math.ceil((now() + 400 * DAY) / 1000));
    return { signedOut: everywhere ? "everywhere" : true };
  }

  // MCP connections (server/oauth.mjs grants): one per app signed in through the browser.
  const grantsKey = (email) => `oauth-grants#${sha(email)}`;
  async function connections(headers) {
    const { email } = await siteSession(headers);
    const out = [];
    for (const id of await store.members(grantsKey(email))) {
      const g = await store.get(`oauth-grant#${id}`);
      if (g && g.email === email) out.push({ id, name: g.client_name || null, host: g.host || null, since: new Date(g.first).toISOString(), used: new Date(g.last).toISOString() });
      else await store.removeFromSet(grantsKey(email), id);
    }
    return { connections: out.sort((a, b) => b.used.localeCompare(a.used)) };
  }
  async function dropConnection(headers, id) {
    const { email } = await siteSession(headers);
    const g = await store.get(`oauth-grant#${id}`);
    if (!g || g.email !== email) throw new HttpError(404, "No such connection.");
    await store.del(`oauth-grant#${id}`);
    await store.removeFromSet(grantsKey(email), id);
    return { deleted: id };
  }
  async function dropConnections(email) {
    for (const id of await store.members(grantsKey(email))) await store.del(`oauth-grant#${id}`);
    await store.del(grantsKey(email));
  }

  // A computer starting over with a new record key deletes what it sent encrypted: it needs the
  // person to have signed in within FRESH_MS, on the site or on the computer (workstub login).
  async function resetKey(headers, body) {
    const p = await member(headers);
    await limit(`keyreset#${sha(p.email)}`, 5, DAY);
    const fresh = now() - (p.auth ?? p.iat) <= FRESH_MS;
    return rec.resetKey(p.email, body, { fresh, register: isDevice(p), stale: p.scope === "site" ? "To be sure it's you, sign in again on workstub.dev/account, then do this within 10 minutes." : "To be sure it's you, sign this computer in again first (workstub login), then run this again within 10 minutes." });
  }

  async function exportAccount(headers) {
    const { email } = await siteSession(headers);
    await limit(`account#${sha(email)}`, 20, DAY);
    const { list } = await keys(headers);
    return { exported: new Date(now()).toISOString(), email, ...(await rec.exportAll(email)), apiKeys: list.map(({ name, created }) => ({ name, created })) };
  }

  // Deleting an account, by its owner: the plan ends now (no refund is made here), then
  // everything goes, as it would 90 days after a plan ends.
  async function deleteAccount(headers, { confirm }) {
    const { email } = await siteSession(headers, { fresh: true });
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
  // independent timestamp), and can be emailed to the account's owner (send: "me"), at most 50 a
  // day per account.
  async function v1(method, path, query, headers, body) {
    if (method !== "GET" && /^\/v1\/payment(?:\/|$)/.test(path)) await paymentChange(headers);
    return onBook(await apiUser(headers), method, path, query, body);
  }
  // Payment details change only with someone who just proved who they are: the site's session
  // (the app), signed in within PAY_FRESH_MS; else the app signs in again (reauth) and retries.
  // Scripts and computers (API keys, device sessions, plan tokens) can read them, masked, only.
  // The MCP server's tools don't come here: the agent's own sign-in (OAuth) is its proof.
  const PAY_FRESH_MS = 5 * 60e3;
  async function paymentChange(headers) {
    const p = read(tokenOf(headers), "session");
    if (!p || p.scope !== "site") throw new HttpError(403, "Change payment details in the app (Settings, Business) or through your agent.");
    await live(p);
    if (!(now() - (p.auth ?? p.iat) <= PAY_FRESH_MS)) throw new HttpError(401, "To be sure it's you, sign in again to change payment details.", { reauth: true });
  }
  // A problem report says where it came from, in its own words.
  const PROBLEM_VIA = { app: "the app or the API", agent: "the agent (MCP)" };
  // via: who is asking ("app": the API; "agent": the MCP server), for the email about payment
  // changes and a problem report's "Sent from".
  async function onBook(email, method, path, query = {}, body = {}, via = "app") {
    if (method === "POST" && path === "/v1/problems") return ping.problem(email, body, PROBLEM_VIA[via]);
    const book = rec.book(email, { via });
    const tz = (await book.read()).settings.tz;
    const send = async (m) => { await limit(`send#${sha(email)}`, 50, DAY); return rec.sendDocuments(email, m); };
    // Without Professional: what this work comes to, and the link to upgrade (server/offer.mjs).
    const gate = async (summary) => { if (!(await subscriptionOf(email))) throw new ApiError(402, offer(summary, await checkoutUrl(email))); };
    // With Professional, a preview is the document as Make produces it, less the proof.
    const pro = async () => !!(await subscriptionOf(email));
    const call = bookApi(book, { now: () => new Date(now()), proof: true, seal: (data) => seal(data, (m) => edSign(null, m, key).toString("base64url"), timestampOf), send, gate, pro });
    const out = await rec.inZone(tz, () => call(method, path, query, body));
    if (out.status !== 200) throw new HttpError(out.status, out.body.error);
    return out.body;
  }

  // The remote MCP server and its browser sign-in (server/oauth.mjs, server/mcp.mjs), on web
  // Requests and Responses: GET/POST /mcp, /oauth/*, /.well-known/oauth-*.
  async function stripeEvent(raw, headers) {
    const out = await ping.webhook(raw, headers);
    if (out.status !== 200) throw new HttpError(out.status, out.body.error);
    return out.body;
  }

  const auth = oauth({ store, now, site, sign, read, login, verifyCode, googleLogin, googleClientId, revokedSince, limit });
  async function web(req, ip = "?") {
    try {
      if (new URL(req.url).pathname !== "/mcp") return (await auth.handle(req, ip)) || new Response("Not found", { status: 404 });
      const { token, deny } = auth.user(req);
      if (deny) return deny;
      try { await live(token); } catch (e) { if (e instanceof HttpError && e.status === 401) return auth.denied(e.message); throw e; }
      const { email } = token;
      return await mcpResponse(req, async (method, path, query, body) => {
        await limit(`records#${sha(email)}`, 2000, DAY);
        return onBook(email, method, path, query, body, "agent");
      });
    } catch (e) {
      const status = statusOf(e);
      if (status === 500) logError(e);
      return new Response(JSON.stringify({ error: status === 500 ? "Something went wrong on our side." : e instanceof HttpError ? e.message : "That request isn't valid." }), { status, headers: { "Content-Type": "application/json" } });
    }
  }

  async function handle({ method, path, query = {}, headers = {}, body = {}, ip = "?", raw = "" }) {
    if (path.startsWith("/v1/")) return v1(method, path, query, headers, body);
    if (method === "POST" && path === "/api/stripe/webhook") return stripeEvent(raw, headers);
    const apikey = /^\/api\/apikeys\/([0-9a-f]{12})$/.exec(path);
    if (method === "GET" && path === "/api/apikeys") return { keys: (await keys(headers)).list };
    if (method === "POST" && path === "/api/apikeys") return makeKey(headers, body);
    if (method === "DELETE" && apikey) return dropKey(headers, apikey[1]);
    if (method === "POST" && path === "/api/sync/config") { const { email, device } = await syncer(headers); return rec.saveConfig(email, body, { register: device }); }
    if (method === "GET" && path === "/api/sync/config") return rec.getConfig((await member(headers, { sync: true })).email);
    if (method === "POST" && path === "/api/sync/key") return resetKey(headers, body);
    if (method === "POST" && path === "/api/sync/session") { const { email, device } = await syncer(headers); return rec.saveSession(email, body, { register: device }); }
    if (method === "GET" && path === "/api/status") return rec.status((await member(headers)).email);
    const blob = method === "GET" && /^\/api\/sync\/(session|chat)\/([^/]+)$/.exec(path);
    if (blob) return rec.getBlob((await member(headers)).email, blob[1], blob[2]);
    if (method === "POST" && path === "/api/sync/chat") return rec.saveChat(await pro(headers), body);
    if (method === "DELETE" && path === "/api/sync/chats") return rec.deleteChats((await member(headers, { sync: true })).email);
    if (method === "POST" && path === "/api/logout") return logout(headers, body);
    if (method === "GET" && path === "/api/connections") return connections(headers);
    const conn = /^\/api\/connections\/([\w-]{16,64})$/.exec(path);
    if (method === "DELETE" && conn) return dropConnection(headers, conn[1]);
    if (method === "POST" && path === "/api/login") return login(body, ip);
    if (method === "POST" && path === "/api/login/verify") return verifyCode(body, ip);
    if (method === "POST" && path === "/api/login/oauth") return oauthLogin(headers);
    if (method === "POST" && path === "/api/token/mcp") return mcpToken(headers);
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
  handle.schedule = async (print = console.log) => {
    const log = (m) => print(redact(m));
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
        logError(`daily run failed for ${h}:`, e);
      }
    }
    // Not caught: if the alert can't be sent, the run fails and the Lambda's error alarm fires.
    if (failures.length && alertTo) await mail(alertTo, `Workstub daily run: ${failed} account${failed === 1 ? "" : "s"} failed`, `${done} delivered, ${deleted} deleted, ${failed} failed:\n\n${failures.join("\n")}\n\nThe failed accounts are tried again on the next run. Details are in the workstub-api logs.\n`);
    return { done, failed, deleted };
  };
  handle.web = web;
  // Waits (at most ms) for pings still being published: the Lambda calls it before it returns.
  handle.flush = ping.flush;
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
    const out = await handle({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers, body, ip, raw: rawBody || "" });
    return { status: 200, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(out) };
  } catch (e) {
    const status = statusOf(e);
    if (status === 500) logError(e);
    return { status, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ error: status === 500 ? "Something went wrong on our side." : e instanceof HttpError ? e.message : "That request isn't valid.", ...(e instanceof HttpError ? e.extra : {}) }) };
  }
}
