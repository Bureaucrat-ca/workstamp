// Pings to the owner (server/pings.mjs): business events published to the alerts topic, through a
// recording publisher here. Publishing never fails or slows a request, and logs keep no address.
// Fixed clocks only: the server's and the store's are the same mutable one.
import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync } from "node:crypto";
import { describe, test } from "node:test";
import { api, respond } from "../server/app.mjs";
import { fakeGoogle, installFakes, memoryStore, recordingPublisher } from "../server/fakes.mjs";
import { signToken } from "../lib/tokens.mjs";
import { emf } from "../server/pings.mjs";

const SITE = "http://127.0.0.1:1";
const T0 = Date.parse("2030-03-10T15:00:00Z");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const WHSEC = "whsec_test_fake";

function make(extra = {}) {
  const clock = { t: T0 };
  const now = () => clock.t;
  const { deps: d0 } = installFakes();
  const google = fakeGoogle(now); // its tokens on this clock
  const rec = recordingPublisher();
  const metrics = [], errors = [];
  const store = memoryStore(now);
  const downloads = { total: 100, fail: false };
  const deps = { ...d0, store, now, googleJwks: google.jwks, publish: rec.publish, metric: (line) => metrics.push(JSON.parse(line)), stripeWebhookSecret: WHSEC, downloads: async () => { if (downloads.fail) throw new Error("GitHub said no"); return downloads.total; }, ...extra };
  const mails = [];
  const mail0 = deps.mail;
  deps.mail = async (...a) => { mails.push(a); return mail0(...a); };
  const h = api({ ...deps, site: SITE });
  const call = async (method, path, body, token, headers = {}) => {
    const rawBody = typeof body === "string" ? body : body ? JSON.stringify(body) : "";
    const out = await respond(h, { method, url: path, headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...headers }, rawBody, ip: "1.1.1.1" }, "x");
    return { status: out.status, body: JSON.parse(out.body) };
  };
  const codeOf = (email) => /\b(\d{6})\b/.exec(mails.filter((x) => x[0] === email).at(-1)[2])[1];
  const session = async (email) => { await call("POST", "/api/login", { email }); return (await call("POST", "/api/login/verify", { email, code: codeOf(email) })).body.session; };
  const googleToken = (email) => google.token({ email });
  // A computer's own sign-in (what workstub login keeps), made with the fake server's key.
  const deviceSession = (email) => signToken({ kind: "session", scope: "device", email, iat: now(), exp: now() + 864e5, auth: now(), jti: "j" + Math.random().toString(36).slice(2) }, deps.key);
  const computer = (id, about = {}) => ({ id, public: generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x, ...about });
  const syncConfig = (token, device) => call("POST", "/api/sync/config", { device, keyfp: "a".repeat(16), config: { updated: new Date(now()).toISOString() } }, token);
  const sent = async () => { await h.flush(); return rec.sent; };
  return { h, deps, rec, sent, metrics, errors, store, clock, call, session, googleToken, deviceSession, computer, syncConfig, downloads };
}

describe("new account", () => {
  test("the first sign-in with an emailed code is published once, with the email and how", async () => {
    const t = make();
    await t.session("maya@example.com");
    await t.session("maya@example.com");
    const s = await t.sent();
    assert.equal(s.length, 1);
    assert.equal(s[0].subject, "Workstub: new account");
    assert.match(s[0].message, /maya@example\.com/);
    assert.match(s[0].message, /emailed code/);
  });
  test("with Google: the method says Google", async () => {
    const t = make();
    assert.equal((await t.call("POST", "/api/login/google", { credential: t.googleToken("noor@example.com") })).status, 200);
    const [m] = await t.sent();
    assert.equal(m.subject, "Workstub: new account");
    assert.match(m.message, /noor@example\.com/);
    assert.match(m.message, /Google/);
  });
  test("an account that already syncs (acct# kept before pings existed) isn't new", async () => {
    const t = make();
    await t.store.put(`acct#${sha("old@example.com")}`, { email: "old@example.com", devices: {}, ledger: {} });
    await t.session("old@example.com");
    assert.deepEqual(await t.sent(), []);
  });
});

describe("publishing never fails or slows a request", () => {
  test("a publisher that throws: the sign-in works, the error is logged without the address", async (ctx) => {
    const logged = [];
    ctx.mock.method(console, "error", (...a) => logged.push(a.join(" ")));
    const t = make({ publish: async () => { throw new Error("SNS refused a message about maya@example.com"); } });
    const s = await t.session("maya@example.com");
    assert.ok(s, "signed in");
    await t.h.flush();
    assert.ok(logged.some((l) => l.includes("SNS refused")), "the failure is logged");
    assert.ok(logged.every((l) => !l.includes("maya@example.com")), "with no address");
  });
  test("a publisher that never answers: the request answers anyway, and flush gives up at its limit", async () => {
    let started = 0;
    const t = make({ publish: () => { started++; return new Promise(() => {}); } });
    assert.ok(await t.session("maya@example.com"));
    assert.equal(await t.h.flush(0), false, "not settled: flush returned at its limit");
    assert.equal(started, 1, "it was started");
  });
});

describe("new computer", () => {
  test("a computer registered by its first sync: email, OS and plugin version, once", async () => {
    const t = make();
    await t.session("maya@example.com");
    await t.sent();
    t.rec.sent.length = 0;
    const tok = t.deviceSession("maya@example.com");
    const desk = t.computer("desk-00001", { os: "darwin-arm64", version: "0.6.15" });
    assert.equal((await t.syncConfig(tok, desk)).status, 200);
    assert.equal((await t.syncConfig(tok, desk)).status, 200);
    const s = await t.sent();
    assert.equal(s.length, 1);
    assert.equal(s[0].subject, "Workstub: new computer");
    assert.match(s[0].message, /maya@example\.com/);
    assert.match(s[0].message, /darwin-arm64/);
    assert.match(s[0].message, /0\.6\.15/);
    assert.match(s[0].message, /1 computer\b/);
  });
  test("an older helper sends neither: said unknown; what it sends is never stored", async () => {
    const t = make();
    const tok = t.deviceSession("ana@example.com");
    await t.syncConfig(tok, t.computer("laptop-0001"));
    await t.syncConfig(tok, t.computer("laptop-0002", { os: "linux-x64\nBcc: x", version: "9".repeat(200) }));
    const s = (await t.sent()).filter((m) => m.subject === "Workstub: new computer");
    assert.equal(s.length, 2);
    assert.match(s[0].message, /OS unknown, plugin unknown/);
    assert.ok(!s[1].message.includes("\nBcc"), "no line breaks from the computer");
    assert.ok(s[1].message.length < 400, "kept short");
    const a = await t.store.get(`acct#${sha("ana@example.com")}`);
    assert.deepEqual(Object.keys(a.devices["laptop-0002"]).sort(), ["added", "keyfp", "public"]);
  });
});

// A Stripe event, signed as Stripe signs them (t=<seconds>,v1=<HMAC-SHA256 of "t.body">).
const signed = (body, secret = WHSEC, at = T0) => { const t = Math.floor(at / 1000); return { "stripe-signature": `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}` }; };
const event = (id, type, object, extra = {}) => JSON.stringify({ id, type, data: { object, ...extra } });
const invoice = (reason, more = {}) => ({ object: "invoice", billing_reason: reason, customer_email: "maya@example.com", amount_paid: 1900, amount_due: 1900, currency: "usd", attempt_count: 1, parent: { subscription_details: { metadata: { account: "maya@example.com", app: "workstub" } } }, ...more });
const sub = (more = {}) => ({ object: "subscription", id: "sub_1", metadata: { account: "maya@example.com", app: "workstub" }, cancel_at_period_end: false, current_period_end: Math.floor(Date.parse("2030-04-10T00:00:00Z") / 1000), ...more });

describe("Stripe webhook", () => {
  const post = (t, body, headers = signed(body)) => t.call("POST", "/api/stripe/webhook", body, null, headers);
  test("started, renewed, failed and cancelled are each published with the email and amount", async () => {
    const t = make();
    for (const [id, type, obj, extra] of [
      ["evt_1", "invoice.paid", invoice("subscription_create")],
      ["evt_2", "invoice.paid", invoice("subscription_cycle", { amount_paid: 1900, currency: "usd" })],
      ["evt_3", "invoice.payment_failed", invoice("subscription_cycle", { amount_paid: 0, attempt_count: 2, next_payment_attempt: Math.floor(Date.parse("2030-03-13T00:00:00Z") / 1000) })],
      ["evt_4", "customer.subscription.updated", sub({ cancel_at_period_end: true }), { previous_attributes: { cancel_at_period_end: false } }],
      ["evt_5", "customer.subscription.deleted", sub({ status: "canceled" })],
    ]) assert.equal((await post(t, event(id, type, obj, extra))).status, 200, type);
    const s = await t.sent();
    assert.deepEqual(s.map((m) => m.subject), ["Workstub: subscription started", "Workstub: renewal paid", "Workstub: payment failed", "Workstub: cancelled", "Workstub: cancelled"]);
    for (const m of s) assert.match(m.message, /maya@example\.com/);
    assert.match(s[0].message, /19\.00 USD/);
    assert.match(s[1].message, /19\.00 USD/);
    assert.match(s[2].message, /19\.00 USD/);
    assert.match(s[2].message, /attempt 2/);
    assert.match(s[3].message, /2030-04-10/);
    assert.match(s[4].message, /ended/);
  });
  test("an event Stripe sends again is published once; other events and other apps' are not", async () => {
    const t = make();
    const body = event("evt_9", "invoice.paid", invoice("subscription_cycle"));
    await post(t, body);
    await post(t, body);
    await post(t, event("evt_10", "customer.created", { object: "customer" }));
    await post(t, event("evt_11", "invoice.paid", invoice("subscription_cycle", { parent: { subscription_details: { metadata: { app: "other" } } } })));
    await post(t, event("evt_12", "customer.subscription.updated", sub({ cancel_at_period_end: true }), { previous_attributes: { metadata: {} } }));
    assert.equal((await t.sent()).length, 1);
  });
  test("a bad or old signature, or none: 400 and a failure metric; nothing published", async () => {
    const t = make();
    const body = event("evt_1", "invoice.paid", invoice("subscription_create"));
    assert.equal((await post(t, body, signed(body, "whsec_wrong"))).status, 400);
    assert.equal((await post(t, body, signed(body, WHSEC, T0 - 600e3))).status, 400, "older than 5 minutes");
    assert.equal((await post(t, body, {})).status, 400);
    assert.equal((await post(t, body + " ", signed(body))).status, 400, "the body changed");
    assert.deepEqual(await t.sent(), []);
    assert.equal(t.metrics.length, 4);
    for (const m of t.metrics) { assert.equal(m.StripeWebhookFailures, 1); assert.equal(m.Reason, "signature"); }
  });
  test("a failure while handling it: 500 (Stripe tries again) and a failure metric", async (ctx) => {
    ctx.mock.method(console, "error", () => {});
    const t = make();
    const put = t.store.put;
    t.store.put = async (k, ...a) => { if (k.startsWith("stripe-event#")) throw new Error("DynamoDB is down"); return put(k, ...a); };
    const body = event("evt_1", "invoice.paid", invoice("subscription_create"));
    assert.equal((await post(t, body)).status, 500);
    assert.equal(t.metrics.length, 1);
    assert.equal(t.metrics[0].Reason, "processing");
  });
});

describe("daily run", () => {
  const day = 864e5;
  test("new downloads since yesterday's total, with the day's new accounts and computers", async () => {
    const t = make();
    await t.h.schedule(() => {}); // the first run keeps the total it starts from
    assert.deepEqual((await t.sent()).filter((m) => m.subject === "Workstub: daily"), []);
    t.clock.t += day;
    await t.session("maya@example.com");
    await t.session("noor@example.com");
    await t.syncConfig(t.deviceSession("maya@example.com"), t.computer("desk-00001", { os: "linux-x64", version: "0.6.15" }));
    t.clock.t += day;
    t.downloads.total = 112;
    t.rec.sent.length = 0;
    await t.h.schedule(() => {});
    const [m, ...more] = await t.sent();
    assert.deepEqual(more, []);
    assert.equal(m.subject, "Workstub: daily");
    assert.match(m.message, /12 new downloads \(total 112\)/);
    assert.match(m.message, /2030-03-11: 2 new accounts, 1 new computer\b/);
    t.rec.sent.length = 0;
    await t.h.schedule(() => {});
    assert.deepEqual(await t.sent(), [], "run again the same day: nothing again");
  });
  test("a quiet day sends nothing; GitHub failing doesn't fail the run or lose the total", async (ctx) => {
    ctx.mock.method(console, "error", () => {});
    const t = make();
    await t.h.schedule(() => {});
    t.clock.t += day;
    await t.h.schedule(() => {});
    assert.deepEqual(await t.sent(), []);
    t.clock.t += day;
    t.downloads.fail = true;
    t.downloads.total = 150;
    assert.deepEqual(await t.h.schedule(() => {}), { done: 0, failed: 0, deleted: 0 });
    t.clock.t += day;
    t.downloads.fail = false;
    await t.h.schedule(() => {});
    assert.match((await t.sent())[0].message, /50 new downloads \(total 150\)/);
  });
});

describe("report a problem: POST /v1/problems", () => {
  test("published with the account's email to reply to, and the details given", async () => {
    const t = make();
    const s = await t.session("maya@example.com");
    await t.sent();
    t.rec.sent.length = 0;
    const r = await t.call("POST", "/v1/problems", { what: "The invoice total is blank.", details: { appVersion: "0.6.15", page: "/app#documents", browser: "Firefox 140", lastError: "Something went wrong." } }, s);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { sent: true });
    const [m] = t.rec.sent;
    assert.equal(m.subject, "Workstub: problem report");
    assert.match(m.message, /Reply to: maya@example\.com/);
    assert.match(m.message, /The invoice total is blank\./);
    for (const x of ["0.6.15", "/app#documents", "Firefox 140", "Something went wrong."]) assert.ok(m.message.includes(x), x);
  });
  test("what happened is needed, at most 5000 characters; signed in only", async () => {
    const t = make();
    const s = await t.session("maya@example.com");
    assert.equal((await t.call("POST", "/v1/problems", {}, s)).status, 400);
    assert.equal((await t.call("POST", "/v1/problems", { what: "   " }, s)).status, 400);
    assert.equal((await t.call("POST", "/v1/problems", { what: "x".repeat(5001) }, s)).status, 400);
    assert.equal((await t.call("POST", "/v1/problems", { what: "x".repeat(5000) }, s)).status, 200);
    assert.equal((await t.call("POST", "/v1/problems", { what: "Hi" })).status, 401);
  });
  test("5 an hour per account: the 6th is refused, another account isn't, and the next hour works", async () => {
    const t = make();
    const s = await t.session("maya@example.com"), o = await t.session("noor@example.com");
    for (let i = 0; i < 5; i++) assert.equal((await t.call("POST", "/v1/problems", { what: `Report ${i}` }, s)).status, 200);
    const r = await t.call("POST", "/v1/problems", { what: "Report 6" }, s);
    assert.equal(r.status, 429);
    assert.equal((await t.call("POST", "/v1/problems", { what: "Mine" }, o)).status, 200);
    t.clock.t += 3600e3;
    assert.equal((await t.call("POST", "/v1/problems", { what: "Later" }, s)).status, 200);
  });
  test("when it can't be published: the person is told, a failure metric is emitted, no address logged", async (ctx) => {
    const logged = [];
    ctx.mock.method(console, "error", (...a) => logged.push(a.join(" ")));
    let fail = false;
    const rec = recordingPublisher();
    const t = make({ publish: async (m) => { if (fail) throw new Error("SNS down for maya@example.com"); return rec.publish(m); } });
    const s = await t.session("maya@example.com");
    fail = true;
    const r = await t.call("POST", "/v1/problems", { what: "It broke." }, s);
    assert.equal(r.status, 502);
    assert.match(r.body.error, /try again/i);
    assert.deepEqual(t.metrics.map((m) => [m.ProblemReportFailures, m._aws.CloudWatchMetrics[0].Namespace]), [[1, "Workstub"]]);
    assert.ok(logged.every((l) => !l.includes("maya@example.com")));
  });
});

test("EMF: one metric in the Workstub namespace, no dimensions, the time given", () => {
  const line = JSON.parse(emf("StripeWebhookFailures", { Reason: "signature" }, T0));
  assert.deepEqual(line, { _aws: { Timestamp: T0, CloudWatchMetrics: [{ Namespace: "Workstub", Dimensions: [[]], Metrics: [{ Name: "StripeWebhookFailures", Unit: "Count" }] }] }, StripeWebhookFailures: 1, Reason: "signature" });
});

describe("production pieces (server/outside.mjs), without the network", () => {
  test("downloads: every release's binaries summed across pages; checksums not counted; the token if there is one", async () => {
    const { githubDownloads } = await import("../server/outside.mjs");
    const asked = [];
    const page = (n, count) => Array.from({ length: n }, (_, i) => ({ tag_name: `v0.${i}`, assets: [{ name: "workstub-linux-x64", download_count: count }, { name: "SHA256SUMS", download_count: 999 }] }));
    const fetchFn = async (url, opts) => { asked.push([url, opts.headers]); const p = Number(new URL(url).searchParams.get("page")); return { ok: true, json: async () => (p === 1 ? page(100, 2) : page(3, 1)) }; };
    assert.equal(await githubDownloads({ fetchFn, token: "ghp_fake" })(), 203);
    assert.equal(asked.length, 2);
    assert.match(asked[0][0], /^https:\/\/api\.github\.com\/repos\/bureaucrat-ca\/workstub\/releases\?per_page=100&page=1$/);
    assert.equal(asked[0][1].Authorization, "Bearer ghp_fake");
    const anon = [];
    await githubDownloads({ fetchFn: async (u, o) => { anon.push(o.headers); return { ok: true, json: async () => [] }; } })();
    assert.equal(anon[0].Authorization, undefined);
    await assert.rejects(githubDownloads({ fetchFn: async () => ({ ok: false, status: 403, json: async () => ({}) }) })(), /403/);
  });
  test("an SNS subject: one printable ASCII line under 100 characters", async () => {
    const { snsSubject } = await import("../server/outside.mjs");
    assert.equal(snsSubject("Workstub: new account"), "Workstub: new account");
    assert.equal(snsSubject("Workstub: Zoë\nBcc: x"), "Workstub: Zo? Bcc: x");
    assert.equal(snsSubject("x".repeat(150)).length, 99);
  });
});

describe("report_problem, the agent's tool (server/mcp.mjs)", () => {
  const rpc = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
  test("it sends what happened with the plugin's version, OS and last sync error to POST /v1/problems", async () => {
    const { mcpResponse } = await import("../server/mcp.mjs");
    const calls = [];
    const run = async (method, path, query, body) => { calls.push({ method, path, body }); return { sent: true }; };
    const post = async (msg) => (await (await mcpResponse(new Request("http://x/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify(msg) }), run)).json()).result;
    const tool = (await post(rpc(1, "tools/list"))).tools.find((x) => x.name === "report_problem");
    assert.ok(tool, "listed");
    assert.equal(tool.annotations.readOnlyHint, false);
    assert.deepEqual(tool.inputSchema.required, ["what"]);
    const r = await post(rpc(2, "tools/call", { name: "report_problem", arguments: { what: "Sync fails on my laptop.", pluginVersion: "0.6.15", os: "darwin-arm64", lastSyncError: "The server answered 500." } }));
    assert.deepEqual(JSON.parse(r.content[0].text), { sent: true });
    assert.deepEqual(calls, [{ method: "POST", path: "/v1/problems", body: { what: "Sync fails on my laptop.", details: { pluginVersion: "0.6.15", os: "darwin-arm64", lastSyncError: "The server answered 500." } } }]);
  });
  test("through the account's MCP server: published, said to come from the agent", async () => {
    const t = make();
    const tok = signToken({ kind: "mcp", scope: "mcp", email: "maya@example.com", iat: T0, exp: T0 + 3600e3 }, t.deps.key);
    const req = new Request(SITE + "/mcp", { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify(rpc(1, "tools/call", { name: "report_problem", arguments: { what: "Hours are missing.", pluginVersion: "0.6.15" } })) });
    const res = await t.h.web(req);
    assert.equal(res.status, 200);
    const [m] = await t.sent();
    assert.equal(m.subject, "Workstub: problem report");
    assert.match(m.message, /Sent from: the agent \(MCP\)/);
    assert.match(m.message, /Plugin version: 0\.6\.15/);
  });
});
