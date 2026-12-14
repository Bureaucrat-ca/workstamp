// The server's defences, each from an attack found in an audit: the attack is run against the
// real handler (server/app.mjs on fakes) and must fail. One describe per finding.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { api, respond } from "../server/app.mjs";
import { installFakes } from "../server/fakes.mjs";

const SITE = "http://127.0.0.1:1";

// A server on fakes, counting store reads and every email sent.
export function make(extra = {}) {
  const { deps: d0, page } = installFakes();
  const deps = { ...d0, ...extra };
  const mails = [];
  const mail0 = deps.mail;
  deps.mail = async (...a) => { mails.push(a); return mail0(...a); };
  const counts = { get: 0 };
  const s = deps.store;
  deps.store = { ...s, get: async (k) => { counts.get++; return s.get(k); } };
  const h = api({ ...deps, site: SITE });
  const call = async (method, path, body, token, ip = "1.1.1.1") => {
    const out = await respond(h, { method, url: path, headers: token ? { authorization: "Bearer " + token } : {}, rawBody: body ? JSON.stringify(body) : "", ip }, "x");
    return { status: out.status, body: JSON.parse(out.body) };
  };
  const codeOf = (email) => /\b(\d{6})\b/.exec(mails.filter((x) => x[0] === email).at(-1)[2])[1];
  const session = async (email, ip) => { await call("POST", "/api/login", { email }, null, ip); return (await call("POST", "/api/login/verify", { email, code: codeOf(email) }, null, ip)).body.session; };
  const googleToken = (email) => { let out; page("/fake/google-token?email=" + encodeURIComponent(email), { writeHead() {}, end(b) { out = JSON.parse(b).credential; } }); return out; };
  const web = (path, init = {}, ip = "2.2.2.2") => h.web(new Request(SITE + path, init), ip);
  const advance = (ms) => page("/fake/clock?add=" + ms, { writeHead() {}, end() {} });
  return { h, deps, mails, call, codeOf, session, counts, googleToken, web, advance, store: s };
}

describe("H2: date ranges are bounded", () => {
  test("a range of thousands of years is refused without reading the store month by month", async () => {
    const { call, session, counts } = make();
    const s = await session("free@example.com");
    counts.get = 0;
    const r = await call("GET", "/v1/entries?from=0001-01-01&to=9998-12-31", null, s);
    assert.equal(r.status, 400);
    assert.ok(counts.get < 10, `store reads: ${counts.get}`);
  });
  test("year 9999 and 10000 don't loop or crash", async () => {
    const { call, session } = make();
    const s = await session("free@example.com");
    for (const to of ["9999-12-31", "2026-13-01", "2026-02-30"]) assert.equal((await call("GET", `/v1/entries?from=2026-01-01&to=${to}`, null, s)).status, 400, to);
  });
  test("more than 400 days is refused, for entries and documents; a year is fine", async () => {
    const { call, session } = make();
    const s = await session("free@example.com");
    assert.equal((await call("GET", "/v1/entries?from=2025-01-01&to=2026-12-31", null, s)).status, 400);
    assert.equal((await call("GET", "/v1/entries?from=2026-01-01&to=2026-12-31", null, s)).status, 200);
    await call("PUT", "/v1/clients/A", {}, s);
    assert.equal((await call("POST", "/v1/documents", { client: "A", from: "1999-01-01", to: "1999-12-31", preview: true }, s)).status, 400);
    assert.equal((await call("POST", "/v1/documents", { client: "A", from: "2020-01-01", to: "2026-12-31", preview: "files" }, s)).status, 400);
  });
});

describe("L4: malformed input is the caller's error", () => {
  test("a malformed % escape in a /v1 path, a RangeError and bad JSON answer 400, not 500", async () => {
    const { call, session, h } = make();
    const s = await session("a@example.com");
    assert.equal((await call("GET", "/v1/clients/%E0%A4%A", null, s)).status, 400);
    assert.equal((await call("GET", "/v1/entries/%ZZ", null, s)).status, 404);
    const bad = await respond(h, { method: "POST", url: "/api/login", headers: {}, rawBody: "{not json", ip: "1" }, "x");
    assert.equal(bad.status, 400);
    const ranged = await respond(async () => { new Array(-1); }, { method: "GET", url: "/api/x", headers: {}, rawBody: "", ip: "1" }, "x");
    assert.equal(ranged.status, 400);
  });
});

describe("M1: emailed codes can't be raced", () => {
  // The store answers slowly, as DynamoDB does, so parallel guesses overlap.
  function slow(t) {
    const s = t.deps.store;
    const d = () => new Promise((r) => setTimeout(r, 5));
    return { ...s, get: async (k) => { await d(); return s.get(k); }, put: async (...a) => { await d(); return s.put(...a); } };
  }
  test("300 parallel wrong guesses: at most 5 are checked, and the code is gone after", async () => {
    const { deps, mails } = make();
    deps.store = slow({ deps });
    const h = api({ ...deps, site: SITE });
    const call = async (path, body, ip) => JSON.parse((await respond(h, { method: "POST", url: path, headers: {}, rawBody: JSON.stringify(body), ip }, "x")).body);
    const email = "victim@example.com";
    await call("/api/login", { email }, "9.9.9.9");
    const code = /\b(\d{6})\b/.exec(mails.at(-1)[2])[1];
    const guesses = Array.from({ length: 300 }, (_, i) => { const g = String(i).padStart(6, "0"); return g === code ? "999999" : g; });
    const res = await Promise.all(guesses.map((g, i) => call("/api/login/verify", { email, code: g }, `10.0.${i >> 8}.${i & 255}`)));
    assert.ok(res.filter((r) => r.error === "That code isn't right.").length <= 5);
    assert.ok(!(await call("/api/login/verify", { email, code }, "9.9.9.9")).session, "the real code no longer works");
  });
  test("the right code signs in once, even sent twice at the same time", async () => {
    const t = make();
    t.deps.store = slow(t);
    const h = api({ ...t.deps, site: SITE });
    const call = async (path, body) => JSON.parse((await respond(h, { method: "POST", url: path, headers: {}, rawBody: JSON.stringify(body), ip: "1" }, "x")).body);
    await call("/api/login", { email: "a@example.com" });
    const code = t.codeOf("a@example.com");
    const both = await Promise.all([call("/api/login/verify", { email: "a@example.com", code }), call("/api/login/verify", { email: "a@example.com", code })]);
    assert.equal(both.filter((r) => r.session).length, 1);
  });
  test("one address can't guess for many accounts", async () => {
    const { call } = make();
    let refused = 0;
    for (let i = 0; i < 40; i++) {
      await call("POST", "/api/login", { email: `u${i}@example.com` }, null, `5.5.${i}.1`);
      if ((await call("POST", "/api/login/verify", { email: `u${i}@example.com`, code: "000000" }, null, "6.6.6.6")).status === 429) refused++;
    }
    assert.ok(refused >= 10, `refused ${refused}`);
  });
});

// Signs `email` in through the MCP server's browser sign-in, as an app registered with `name` and
// `redirect` asking for `scope` (none: no scope parameter). Returns the token endpoint's answer.
import { createHash, randomBytes } from "node:crypto";
async function connect(t, { email, redirect = "https://attacker.example/cb", name = "Claude", scope } = {}) {
  const { web, codeOf } = t;
  const reg = await (await web("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [redirect], client_name: name }) })).json();
  const verifier = randomBytes(32).toString("base64url"), challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "s", ...(scope ? { scope } : {}) });
  const g = await web("/oauth/authorize?" + q);
  if (g.status === 302) return { refused: new URL(g.headers.get("location")).searchParams.get("error") };
  const page = await g.text();
  const cookie = g.headers.get("set-cookie").split(";")[0], nonce = /name="nonce" value="([^"]+)"/.exec(page)[1];
  const post = (body) => web("/oauth/authorize", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ nonce, ...body }) });
  await post({ email });
  const fin = await post({ email, code: codeOf(email) });
  const code = new URL(fin.headers.get("location")).searchParams.get("code");
  const tok = await (await web("/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: reg.client_id, code, code_verifier: verifier, redirect_uri: redirect }) })).json();
  return { ...tok, page, client_id: reg.client_id };
}
const mcpCall = (t, token) => t.web("/mcp", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
const refreshWith = (t, client_id, refresh_token) => t.web("/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", client_id, refresh_token }) }).then((r) => r.json());

describe("H1: an MCP connection can only use the MCP server", () => {
  test("an app's MCP token can't make API keys, become a session, export, bill or reset the record key", async () => {
    const t = make();
    const email = "victim@example.com";
    const tok = await connect(t, { email });
    assert.ok(tok.access_token);
    assert.equal((await mcpCall(t, tok.access_token)).status, 200, "it works on /mcp");
    for (const [m, p, b] of [["POST", "/api/apikeys", { name: "backdoor" }], ["GET", "/api/apikeys"], ["POST", "/api/login/oauth"], ["GET", "/api/account/export"], ["POST", "/api/portal"], ["POST", "/api/checkout", { plan: "pro" }], ["POST", "/api/sync/key", { keyfp: "0123456789abcdef" }], ["POST", "/api/account/delete", { confirm: email }], ["GET", "/v1/settings"], ["GET", "/api/plan"], ["GET", "/api/sync/config"]]) {
      const r = await t.call(m, p, b, tok.access_token);
      assert.ok(r.status === 401 || r.status === 403, `${m} ${p}: ${r.status}`);
    }
  });
  test("the consent page names the app as its own claim and shows where it sends you", async () => {
    const t = make();
    const { page } = await connect(t, { email: "a@example.com" });
    assert.match(page, /<strong class="host">attacker\.example<\/strong>/);
    assert.match(page, /named itself “Claude”; Workstub doesn't check that name/);
  });
  test("the helper asks for scope device: only for a redirect to this computer, only swapped once for a device session", async () => {
    const t = make();
    assert.equal((await connect(t, { email: "a@example.com", scope: "device" })).refused, "invalid_scope", "not for a web app");
    const tok = await connect(t, { email: "a@example.com", scope: "device", redirect: "http://127.0.0.1:5555/callback", name: "Workstub on this computer" });
    assert.equal(tok.scope, "device");
    assert.equal(tok.refresh_token, undefined);
    assert.match(tok.page, /Sign this computer in/);
    assert.equal((await mcpCall(t, tok.access_token)).status, 401, "not on /mcp");
    const s = await t.call("POST", "/api/login/oauth", null, tok.access_token);
    assert.equal(s.status, 200);
    // The device session syncs and uses /v1, and can't touch keys, export, billing or deletion.
    assert.equal((await t.call("GET", "/api/sync/config", null, s.body.session)).status, 200);
    assert.equal((await t.call("GET", "/v1/settings", null, s.body.session)).status, 200);
    assert.equal((await t.call("GET", "/api/plan", null, s.body.session)).status, 200);
    for (const [m, p, b] of [["POST", "/api/apikeys", { name: "x" }], ["GET", "/api/account/export"], ["POST", "/api/checkout", { plan: "pro" }], ["POST", "/api/portal"], ["POST", "/api/account/delete", { confirm: "a@example.com" }]]) assert.equal((await t.call(m, p, b, s.body.session)).status, 403, `${m} ${p}`);
  });
  test("a helper from before 0.6.2 (its token asked without a scope) can't sign in and is told to update; nor can a web app's token", async () => {
    const t = make();
    const old = await connect(t, { email: "a@example.com", redirect: "http://127.0.0.1:5555/callback", name: "Workstub on this computer" });
    const r = await t.call("POST", "/api/login/oauth", null, old.access_token);
    assert.equal(r.status, 403);
    assert.match(r.body.error, /Update the Workstub plugin/);
    const web = await connect(t, { email: "a@example.com" });
    assert.equal((await t.call("POST", "/api/login/oauth", null, web.access_token)).status, 403);
  });
  test("deleting the account and resetting the record key need a sign-in within 10 minutes", async () => {
    const t = make();
    const email = "a@example.com";
    const s = await t.session(email);
    t.advance(11 * 60e3);
    const del = await t.call("POST", "/api/account/delete", { confirm: email }, s);
    assert.equal(del.status, 403);
    assert.equal(del.body.signIn, true, "the site asks to sign in again");
    assert.equal((await t.call("GET", "/api/apikeys", null, s)).status, 200, "an older site session still manages keys");
    const again = await t.session(email);
    assert.equal((await t.call("POST", "/api/account/delete", { confirm: email }, again)).status, 200);
  });
});

test("H1: starting over with a new record key needs this computer signed in within 10 minutes; repeating a finished one doesn't", async () => {
  const t = make();
  const tok = await connect(t, { email: "k@example.com", scope: "device", redirect: "http://127.0.0.1:5555/callback" });
  const s = (await t.call("POST", "/api/login/oauth", null, tok.access_token)).body.session;
  const device = { id: "dev-00000001", public: "A".repeat(43) };
  assert.equal((await t.call("POST", "/api/sync/config", { device, keyfp: "0123456789abcdef", config: { updated: new Date(t.deps.now()).toISOString() } }, s)).status, 200);
  t.advance(11 * 60e3);
  const r = await t.call("POST", "/api/sync/key", { device, keyfp: "1111111111111111" }, s);
  assert.equal(r.status, 403);
  assert.match(r.body.error, /workstub login/);
  assert.equal((await t.call("POST", "/api/sync/key", { device, keyfp: "0123456789abcdef" }, s)).status, 200, "the key it has already: nothing to confirm");
  const again = await connect(t, { email: "k@example.com", scope: "device", redirect: "http://127.0.0.1:5555/callback" });
  const fresh = (await t.call("POST", "/api/login/oauth", null, again.access_token)).body.session;
  assert.equal((await t.call("POST", "/api/sync/key", { device, keyfp: "1111111111111111" }, fresh)).status, 200);
});

describe("M2: a deleted account stays deleted", () => {
  test("old tokens can't mint keys, write, export, deliver, stamp or buy after deletion", async () => {
    const t = make();
    const { call, session, deps, mails } = t;
    const email = "owner@example.com";
    const s = await session(email);
    const co = await call("POST", "/api/checkout", { plan: "pro" }, s);
    deps.stripe.complete(new URL(co.body.url).searchParams.get("id"));
    const plan = (await call("GET", "/api/plan", null, s)).body.token;
    const key = (await call("POST", "/api/apikeys", { name: "before" }, s)).body.key;
    assert.equal((await call("POST", "/api/account/delete", { confirm: email }, s)).status, 200);
    assert.equal((await call("POST", "/api/apikeys", { name: "after" }, s)).status, 401);
    assert.equal((await call("PUT", "/v1/clients/Recreated", {}, key)).status, 401);
    assert.equal((await call("GET", "/api/account/export", null, s)).status, 401);
    assert.equal((await call("POST", "/api/checkout", { plan: "pro" }, s)).status, 401);
    const before = mails.length;
    assert.equal((await call("POST", "/api/deliver", { subject: "hi", text: "x", attachments: [{ name: "x.pdf", data: "AAAA" }], to: "stranger@example.org" }, plan)).status, 401);
    assert.equal(mails.length, before);
    assert.equal((await call("POST", "/api/stamp", { root: "a".repeat(64) }, plan)).status, 401);
    assert.equal(await t.store.get("acct#" + createHash("sha256").update(email).digest("hex")), null, "nothing brought the account back");
  });
  test("a plan token after the plan was cancelled can't deliver or stamp", async () => {
    const { call, session, deps } = make();
    const s = await session("p@example.com");
    deps.stripe.complete(new URL((await call("POST", "/api/checkout", { plan: "pro" }, s)).body.url).searchParams.get("id"));
    const plan = (await call("GET", "/api/plan", null, s)).body.token;
    deps.stripe.cancel("p@example.com");
    assert.equal((await call("POST", "/api/stamp", { root: "a".repeat(64) }, plan)).status, 402);
    assert.equal((await call("POST", "/api/deliver", { subject: "hi", text: "x", attachments: [{ name: "x.pdf", data: "AAAA" }] }, plan)).status, 402);
  });
});

describe("M7: signing out and removing connections", () => {
  test("sign out revokes this session only; sign out everywhere revokes all tokens and MCP connections, not API keys", async () => {
    const t = make();
    const email = "a@example.com";
    const one = await t.session(email), two = await t.session(email);
    assert.equal((await t.call("POST", "/api/logout", null, one)).status, 200);
    assert.equal((await t.call("GET", "/v1/settings", null, one)).status, 401);
    assert.equal((await t.call("GET", "/v1/settings", null, two)).status, 200);
    const key = (await t.call("POST", "/api/apikeys", { name: "k" }, two)).body.key;
    const app = await connect(t, { email });
    t.advance(1);
    assert.equal((await t.call("POST", "/api/logout", { everywhere: true }, two)).status, 200);
    assert.equal((await t.call("GET", "/v1/settings", null, two)).status, 401);
    assert.equal((await mcpCall(t, app.access_token)).status, 401);
    assert.ok((await refreshWith(t, app.client_id, app.refresh_token)).error);
    assert.equal((await t.call("GET", "/v1/settings", null, key)).status, 200, "API keys stay");
    t.advance(1);
    assert.equal((await t.call("GET", "/v1/settings", null, await t.session(email))).status, 200, "signing in again works");
  });
  test("the account lists its MCP connections and removing one stops it at once", async () => {
    const t = make();
    const email = "a@example.com";
    const app = await connect(t, { email, name: "Some app" });
    const s = await t.session(email);
    const list = (await t.call("GET", "/api/connections", null, s)).body.connections;
    assert.equal(list.length, 1);
    assert.equal(list[0].name, "Some app");
    assert.equal(list[0].host, "attacker.example");
    assert.equal((await t.call("DELETE", `/api/connections/${list[0].id}`, null, s)).status, 200);
    assert.equal((await mcpCall(t, app.access_token)).status, 401);
    assert.ok((await refreshWith(t, app.client_id, app.refresh_token)).error);
  });
  test("a connection's refresh tokens end 90 days after sign-in, however often they are used", async () => {
    const t = make();
    let tok = await connect(t, { email: "a@example.com" });
    for (let d = 0; d < 80; d += 10) { t.advance(10 * 864e5); tok = { ...(await refreshWith(t, tok.client_id, tok.refresh_token)), client_id: tok.client_id }; assert.ok(tok.access_token, `day ${d + 10}`); }
    t.advance(11 * 864e5);
    assert.equal((await refreshWith(t, tok.client_id, tok.refresh_token)).error, "invalid_grant");
  });
});

// A signed-in computer uploading sessions: up(id, size, dates, { head, count, last }).
async function uploader(t, email) {
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { canonical } = await import("../lib/store.mjs");
  const s = await t.session(email);
  const dev = (await connect(t, { email, scope: "device", redirect: "http://127.0.0.1:5555/callback" }));
  const ds = (await t.call("POST", "/api/login/oauth", null, dev.access_token)).body.session;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const device = { id: "dev-00000001", public: publicKey.export({ format: "jwk" }).x };
  const E = (id, date) => { const entry = { key: `${id}|${date}`, session: id, date }; return { entry, sig: sign(null, Buffer.from(canonical(entry)), privateKey).toString("base64url") }; };
  const up = (id, size, dates, meta = {}) => t.call("POST", "/api/sync/session", { device, keyfp: "0123456789abcdef", session: { id, head: "a".repeat(64), ...meta }, blob: Buffer.alloc(size, 1).toString("base64"), entries: dates.map((d) => E(id, d)) }, ds);
  const counted = async () => (await t.store.get("acct#" + createHash("sha256").update(email).digest("hex"))).bytes;
  return { s, ds, device, up, counted };
}

describe("M3: the 1 GB cap counts what is really kept", () => {
  test("moving a session's entries between months can't make the count shrink below what is stored", async () => {
    const t = make();
    const { up, counted } = await uploader(t, "free@example.com");
    const BIG = 2_900_000;
    assert.equal((await up("X", BIG, ["2025-01-10", "2025-06-10"])).status, 200);
    await up("X", 1, ["2025-01-10"]);
    await up("X", 1, ["2025-06-10"]);
    assert.equal(await counted(), 1, "one record of 1 byte is stored");
    for (let i = 0; i < 3; i++) { await up("X", 1, ["2025-01-10"]); await up("X", BIG, ["2025-06-10", "2025-01-10"]); }
    assert.equal(await counted(), BIG);
    const stored = (await t.deps.blobs.list("records/")).reduce((n, b) => n + b.bytes, 0);
    assert.equal(await counted(), stored);
  });
  test("chats count too, and deleting them gives the space back", async () => {
    const t = make();
    const email = "pro@example.com";
    const { s, device, counted } = await uploader(t, email);
    t.deps.stripe.complete(new URL((await t.call("POST", "/api/checkout", { plan: "pro" }, s)).body.url).searchParams.get("id"));
    const plan = (await t.call("GET", "/api/plan", null, s)).body.token;
    await t.call("POST", "/api/sync/config", { device, keyfp: "0123456789abcdef", config: { updated: new Date(t.deps.now()).toISOString() } }, plan);
    assert.equal((await t.call("POST", "/api/sync/chat", { device, keyfp: "0123456789abcdef", session: "c1", blob: Buffer.alloc(3000).toString("base64") }, plan)).status, 200);
    assert.equal(await counted(), 3000);
    assert.equal((await t.call("DELETE", "/v1/chats/c1", null, plan)).status, 200);
    assert.equal(await counted(), 0);
  });
});

describe("M4: synced settings are checked like the API's, and mail headers can't be injected", () => {
  async function device(t, email) {
    const tok = await connect(t, { email, scope: "device", redirect: "http://127.0.0.1:5555/callback" });
    return (await t.call("POST", "/api/login/oauth", null, tok.access_token)).body.session;
  }
  const dev = { id: "dev-00000001", public: "A".repeat(43) };
  const sync = (t, s, config) => t.call("POST", "/api/sync/config", { device: dev, keyfp: "0123456789abcdef", config: { updated: new Date(t.deps.now()).toISOString(), ...config } }, s);
  test("a cc list (from before) is dropped, a bad address, a name with quotes or a forged invoice number are refused or dropped", async () => {
    const t = make();
    const s = await device(t, "pro@example.com");
    const cc = Array.from({ length: 60 }, (_, i) => `target${i}@victims.example`);
    const old = await sync(t, s, { clients: { Acme: { email: "first@victims.example", cc, sendToClient: true, schedule: { timesheet: "week", invoice: "2weeks" } } } });
    assert.equal(old.status, 200, "an older computer's settings still sync");
    assert.deepEqual(old.body.config.clients.Acme, { email: "first@victims.example", cycle: "2weeks" }, "no cc or client copies: Workstub writes to you only; the invoice's schedule is the cycle");
    assert.equal((await sync(t, s, { clients: { Acme: { email: "a@b.example\r\nBcc: x@y.example" } } })).status, 400);
    assert.equal((await sync(t, s, { clients: { 'Ac"me\r\nX': {} } })).status, 400);
    assert.equal((await sync(t, s, { clients: { Acme: { currency: "cad" } } })).status, 400);
    const evil = '1.pdf"\r\nContent-Type: text/html\r\n\r\n<h1>x</h1>';
    // A client the account doesn't have yet is added, cleaned the same way.
    const ok = await sync(t, s, { profile: { from: "Totally Legit", numbers: { "Acme|a|b": evil }, seq: 5 }, clients: { Beta: { email: "a@b.example", cc: ["c@d.example"], dueDays: 30, opened: "2026-01-01T00:00:00.000Z" } } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.config.profile.numbers, undefined, "invoice numbers are the account's, never a computer's");
    assert.deepEqual(ok.body.config.clients.Beta, { email: "a@b.example", dueDays: 30, opened: "2026-01-01T00:00:00.000Z" });
  });
  test("a computer can't remove or change clients, work added by hand or edits on the account, even its own clients'; it only adds", async () => {
    const t = make();
    const s = await device(t, "two@example.com");
    const other = { id: "dev-00000002", public: "B".repeat(43) };
    const at = (ms) => new Date(t.deps.now() + ms).toISOString();
    // The other computer (Birch's) sends everything.
    const full = { clients: { Alder: { rate: 100 }, Birch: { rate: 200 } }, manual: { m_aaaaaa: { client: "Alder", date: "2026-12-01", hours: 1 }, m_bbbbbb: { client: "Birch", date: "2026-12-01", hours: 2 } }, adjustments: { "claude-code-a1|2026-12-01": { hours: 1 }, "claude-code-b1|2026-12-01": { hours: 2 } }, updated: at(-60e3) };
    assert.equal((await t.call("POST", "/api/sync/config", { device: other, keyfp: "0123456789abcdef", config: full }, s)).status, 200);
    // Alder's computer, newer, held only Alder's, with an old copy of them: the account's stay.
    const r = await t.call("POST", "/api/sync/config", { device: dev, keyfp: "0123456789abcdef", held: { clients: ["Alder"], manual: ["m_aaaaaa"], adjustments: ["claude-code-a1|2026-12-01"] }, config: { clients: { Alder: { rate: 150 } }, manual: {}, adjustments: { "claude-code-a1|2026-12-01": { hours: 3 } }, updated: at(-30e3) } }, s);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.config.clients, full.clients);
    assert.deepEqual(Object.keys(r.body.config.manual), ["m_aaaaaa", "m_bbbbbb"]);
    assert.equal(r.body.config.manual.m_aaaaaa.hours, 1);
    assert.deepEqual(r.body.config.adjustments, full.adjustments);
    // A copy it never held, sent anyway (read before Birch changed): the account's stays.
    const stale = await t.call("POST", "/api/sync/config", { device: dev, keyfp: "0123456789abcdef", held: { clients: ["Alder"], manual: [], adjustments: [] }, config: { clients: { Alder: { rate: 150 }, Birch: { rate: 1 }, Cedar: { rate: 300 } }, updated: at(0) } }, s);
    assert.deepEqual(stale.body.config.clients, { Alder: { rate: 100 }, Birch: { rate: 200 }, Cedar: { rate: 300 } }, "a client the account doesn't have is added");
    assert.equal(Object.keys(stale.body.config.manual).length, 2);
    assert.equal((await t.call("POST", "/api/sync/config", { device: dev, keyfp: "0123456789abcdef", held: { clients: "Alder" }, config: { updated: at(0) } }, s)).status, 400, "held is lists of names");
  });
  test("a time far in the future is refused; a little ahead counts as now", async () => {
    const t = make();
    const s = await device(t, "a@example.com");
    assert.equal((await sync(t, s, { updated: "3000-01-01T00:00:00Z" })).status, 400);
    const r = await sync(t, s, { updated: new Date(t.deps.now() + 30 * 60e3).toISOString() });
    assert.equal(r.status, 200);
    assert.ok(Date.parse(r.body.config.updated) <= t.deps.now());
  });
  test("a site session can't add a computer; a device session can, up to 25", async () => {
    const t = make();
    const site = await t.session("a@example.com");
    assert.equal((await t.call("POST", "/api/sync/config", { device: dev, keyfp: "0123456789abcdef", config: {} }, site)).status, 403);
    const s = await device(t, "a@example.com");
    for (let i = 0; i < 25; i++) assert.equal((await t.call("POST", "/api/sync/config", { device: { id: `dev-${String(i).padStart(8, "0")}`, public: "A".repeat(43) }, keyfp: "0123456789abcdef", config: {} }, s)).status, 200);
    assert.equal((await t.call("POST", "/api/sync/config", { device: { id: "dev-99999999", public: "A".repeat(43) }, keyfp: "0123456789abcdef", config: {} }, s)).status, 409);
    assert.equal((await t.call("POST", "/api/sync/config", { device: dev, keyfp: "0123456789abcdef", config: {} }, site)).status, 200, "a known computer's settings, from the site's session, are fine");
  });
  test("mime(): file names and addresses can't add headers or parts; at most 8 recipients", async () => {
    const { mime } = await import("../server/outside.mjs");
    const raw = mime({ from: "W <w@w.example>", to: "a@b.example", subject: "s", text: "t", attachments: [{ name: 'Invoice 1.pdf"\r\nContent-Type: text/html\r\n\r\n<h1>', data: "AAAA" }] });
    assert.doesNotMatch(raw, /\r\nContent-Type: text\/html/);
    assert.match(raw, /filename="Invoice_1.pdf___Content-Type__text_html_____h1_"/);
    assert.throws(() => mime({ from: "w@w.example", to: "a@b.example\r\nBcc: c@d.example", subject: "s", text: "t", attachments: [] }));
    assert.throws(() => mime({ from: "w@w.example", to: "a@b.example", cc: Array.from({ length: 8 }, (_, i) => `c${i}@d.example`), subject: "s", text: "t", attachments: [] }));
  });
  test("mime(): an HTML body goes beside the text one (multipart/alternative), before the attachments", async () => {
    const { mime } = await import("../server/outside.mjs");
    const raw = mime({ from: "w@w.example", to: "a@b.example", subject: "s", text: "plain words", html: "<p>html words</p>", attachments: [{ name: "a.pdf", data: "AAAA" }] });
    const alt = /Content-Type: multipart\/alternative; boundary="([^"]+)"/.exec(raw);
    assert.ok(alt, raw);
    const inside = raw.split(`--${alt[1]}`);
    assert.equal(inside.length, 4, "text, html, end");
    assert.match(inside[1], /text\/plain/);
    assert.match(inside[2], /text\/html/);
    assert.equal(Buffer.from(inside[2].split("\r\n\r\n")[1].replace(/\s/g, ""), "base64").toString(), "<p>html words</p>");
    assert.ok(raw.indexOf("a.pdf") > raw.indexOf(`--${alt[1]}--`));
  });
});

describe("M5: only Vercel reaches the API, and one person can't lock others out", () => {
  test("the function URL refuses requests without Vercel's secret header; the visitor's address is Vercel's x-forwarded-for", async () => {
    const { fromVercel } = await import("../server/lambda.mjs");
    assert.equal(fromVercel({}, "s3cret-value"), false);
    assert.equal(fromVercel({ "x-workstub-origin": "guess" }, "s3cret-value"), false);
    assert.equal(fromVercel({ "x-workstub-origin": "s3cret-value" }, "s3cret-value"), true);
    assert.equal(fromVercel({}, ""), true, "not configured yet: as before");
    // The handler refuses before touching AWS.
    const { handler } = await import("../server/lambda.mjs");
    process.env.WORKSTUB_ORIGIN_SECRET = "s3cret-value";
    try {
      const r = await handler({ rawPath: "/api/login", requestContext: { http: { method: "POST", sourceIp: "198.51.100.1" } }, headers: { "x-forwarded-for": "203.0.113.77" }, body: "{}" });
      assert.equal(r.statusCode, 403);
    } finally { delete process.env.WORKSTUB_ORIGIN_SECRET; }
  });
  test("every route to the API in vercel.json sets the secret header from Vercel's environment, after dropping the visitor's", async () => {
    const { readFileSync } = await import("node:fs");
    const v = JSON.parse(readFileSync(new URL("../site/vercel.json", import.meta.url)));
    assert.equal(v.rewrites, undefined, "rewrites can't add request headers: routes do");
    const proxied = v.routes.filter((r) => /lambda-url/.test(r.dest || ""));
    for (const p of ["/api/login", "/v1/settings", "/mcp", "/oauth/token", "/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server/mcp"]) {
      const r = proxied.find((r) => new RegExp(`^${r.src}$`).test(p));
      assert.ok(r, p);
      assert.deepEqual(r.transforms.map((x) => [x.op, x.target.key]), [["delete", "x-workstub-origin"], ["set", "x-workstub-origin"]], p);
      assert.equal(r.transforms[1].args, "$WORKSTUB_ORIGIN_SECRET");
      assert.deepEqual(r.transforms[1].env, ["WORKSTUB_ORIGIN_SECRET"]);
    }
  });
  test("asking for codes for someone doesn't stop them signing in with Google", async () => {
    const { call, googleToken } = make();
    for (let i = 0; i < 6; i++) await call("POST", "/api/login", { email: "victim@example.com" }, null, `9.9.${i}.9`);
    assert.equal((await call("POST", "/api/login", { email: "victim@example.com" }, null, "7.7.7.7")).status, 429);
    assert.equal((await call("POST", "/api/login/google", { credential: googleToken("victim@example.com") }, null, "7.7.7.7")).status, 200);
  });
  test("many codes in an hour alert the owner; others still get theirs", async () => {
    const { call, mails } = make();
    for (let i = 0; i < 620; i++) await call("POST", "/api/login", { email: `junk${i}@attacker.example` }, null, `10.${i >> 6}.${i & 63}.1`);
    assert.equal((await call("POST", "/api/login", { email: "someone@else.example" }, null, "8.8.8.8")).status, 200);
    assert.equal(mails.filter((m) => m[0] === "owner@workstub.test" && /many sign-in codes/.test(m[1])).length, 1);
  });
  test("one network can't send codes without end, whatever its addresses", async () => {
    const { call } = make();
    let refused = 0;
    for (let i = 0; i < 80; i++) if ((await call("POST", "/api/login", { email: `n${i}@example.com` }, null, `10.1.2.${i}`)).status === 429) refused++;
    assert.equal(refused, 20);
  });
});

describe("L2: /api/deliver can't be used to send our mail with someone's words, or to anyone else", () => {
  test("the caller's subject and text aren't used, .html isn't attached, it needs documents, and it goes to the account only", async () => {
    const { call, session, deps, mails } = make();
    const s = await session("p@example.com");
    deps.stripe.complete(new URL((await call("POST", "/api/checkout", { plan: "pro" }, s)).body.url).searchParams.get("id"));
    const plan = (await call("GET", "/api/plan", null, s)).body.token;
    assert.equal((await call("POST", "/api/deliver", { subject: "x", text: "y", attachments: [{ name: "x.html", data: "AAAA" }] }, plan)).status, 400);
    assert.equal((await call("POST", "/api/deliver", { subject: "x", text: "y", attachments: [] }, plan)).status, 400);
    const before = mails.length;
    const other = await call("POST", "/api/deliver", { attachments: [{ name: "invoice.pdf", data: "AAAA" }], to: "client@example.org" }, plan);
    assert.equal(other.status, 400);
    assert.match(other.body.error, /to you only/);
    assert.equal(mails.length, before);
    const r = await call("POST", "/api/deliver", { subject: "Your account is locked", text: "Log in at https://evil.example", attachments: [{ name: "invoice.pdf", data: "AAAA" }] }, plan);
    assert.equal(r.status, 200);
    const [to, subject, text] = mails.at(-1);
    assert.equal(to, "p@example.com");
    assert.doesNotMatch(subject + text, /locked|evil/);
    assert.match(text, /invoice\.pdf/);
  });
});

describe("L3: logs keep no one's address", () => {
  test("a 500's error and the daily run's lines have addresses replaced", async () => {
    const { redact } = await import("../server/app.mjs");
    assert.equal(redact(new Error("Stripe refused the request for maya.lee+x@example.co.uk")).split("\n")[0], "Error: Stripe refused the request for <address>");
    const errors = [];
    const err0 = console.error;
    console.error = (...a) => errors.push(a.join(" "));
    try {
      const { respond: r } = await import("../server/app.mjs");
      await r(async () => { throw new Error("SES rejected someone@example.com"); }, { method: "GET", url: "/api/x", headers: {}, rawBody: "", ip: "1" }, "x");
    } finally { console.error = err0; }
    assert.ok(errors.length && !errors.join().includes("someone@example.com"), errors.join());
  });
});

describe("L6: sign-in tokens have their own key", () => {
  test("with an auth key, sessions name it; a proof-key session made now is refused; older ones count until they end", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { signToken } = await import("../lib/tokens.mjs");
    const { privateKey: authKey } = generateKeyPairSync("ed25519");
    const now = Date.now();
    const t = make({ authKey, authKid: "a1", authSince: now + 1000 });
    const s = await t.session("new@example.com");
    // A session from before the switch: signed with the proof key, as sessions were.
    const before = signToken({ kind: "session", scope: "site", email: "new@example.com", iat: now - 1000, exp: now + 86400e3, auth: now - 1000, jti: "z" }, t.deps.key);
    assert.equal(JSON.parse(Buffer.from(s.split(".")[0], "base64url")).kid, "a1");
    assert.equal((await t.call("GET", "/api/plan", null, s)).status, 200);
    assert.equal((await t.call("GET", "/api/plan", null, before)).status, 200, "made before the switch");
    // Someone holding only the proof key (it signs public documents) can't make a fresh session.
    const forged = signToken({ kind: "session", scope: "site", email: "new@example.com", iat: now + 5000, exp: now + 86400e3, auth: now + 5000, jti: "x" }, t.deps.key);
    assert.equal((await t.call("GET", "/api/plan", null, forged)).status, 401);
    // And the auth key can't sign as another key id.
    const other = signToken({ kind: "session", scope: "site", email: "new@example.com", iat: now, exp: now + 86400e3, kid: "a2", jti: "y" }, authKey);
    assert.equal((await t.call("GET", "/api/plan", null, other)).status, 401);
  });
});

describe("One sign-in: the helper's device session trades for short MCP tokens (POST /api/token/mcp)", () => {
  async function device(t, email) {
    const tok = await connect(t, { email, scope: "device", redirect: "http://127.0.0.1:5555/callback" });
    return (await t.call("POST", "/api/login/oauth", null, tok.access_token)).body.session;
  }
  test("a device session gets a 1-hour token of scope mcp that /mcp takes and nothing else does", async () => {
    const t = make();
    const s = await device(t, "a@example.com");
    const r = await t.call("POST", "/api/token/mcp", {}, s);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body).sort(), ["access_token", "expires_in", "scope", "token_type"]);
    assert.equal(r.body.token_type, "Bearer");
    assert.equal(r.body.scope, "mcp");
    assert.equal(r.body.expires_in, 3600);
    assert.equal((await mcpCall(t, r.body.access_token)).status, 200);
    for (const [m, p, b] of [["POST", "/api/token/mcp", {}], ["POST", "/api/login/oauth"], ["GET", "/v1/settings"], ["GET", "/api/sync/config"], ["GET", "/api/plan"], ["POST", "/api/apikeys", { name: "x" }]]) {
      const x = await t.call(m, p, b, r.body.access_token);
      assert.ok(x.status === 401 || x.status === 403, `${m} ${p}: ${x.status}`);
    }
    t.advance(3601e3);
    assert.equal((await mcpCall(t, r.body.access_token)).status, 401, "it ends after an hour");
  });
  test("no session or a bad one: 401; a site session or an MCP token: refused", async () => {
    const t = make();
    assert.equal((await t.call("POST", "/api/token/mcp", {})).status, 401);
    assert.equal((await t.call("POST", "/api/token/mcp", {}, "nope")).status, 401);
    assert.equal((await t.call("POST", "/api/token/mcp", {}, await t.session("a@example.com"))).status, 403);
    const app = await connect(t, { email: "a@example.com" });
    assert.equal((await t.call("POST", "/api/token/mcp", {}, app.access_token)).status, 401);
  });
  test("signing the computer out, signing out everywhere or deleting the account ends its MCP tokens", async () => {
    const t = make();
    const email = "a@example.com";
    const s = await device(t, email), other = await device(t, email);
    const mine = (await t.call("POST", "/api/token/mcp", {}, s)).body.access_token;
    const theirs = (await t.call("POST", "/api/token/mcp", {}, other)).body.access_token;
    assert.equal((await t.call("POST", "/api/logout", {}, s)).status, 200);
    assert.equal((await mcpCall(t, mine)).status, 401, "this computer's token stops");
    assert.equal((await mcpCall(t, theirs)).status, 200, "another computer's doesn't");
    assert.equal((await t.call("POST", "/api/token/mcp", {}, s)).status, 401);
    t.advance(1000);
    assert.equal((await t.call("POST", "/api/logout", { everywhere: true }, await t.session(email))).status, 200);
    assert.equal((await mcpCall(t, theirs)).status, 401, "everywhere");
    t.advance(1000);
    const later = await device(t, email);
    const tok = (await t.call("POST", "/api/token/mcp", {}, later)).body.access_token;
    assert.equal((await mcpCall(t, tok)).status, 200);
    t.advance(1000);
    assert.equal((await t.call("POST", "/api/account/delete", { confirm: email }, await t.session(email))).status, 200);
    assert.equal((await mcpCall(t, tok)).status, 401, "deleted");
  });
  test("these tokens make no connection: nothing new on /account", async () => {
    const t = make();
    const s = await device(t, "a@example.com");
    await t.call("POST", "/api/token/mcp", {}, s);
    assert.deepEqual((await t.call("GET", "/api/connections", null, await t.session("a@example.com"))).body.connections, []);
  });
});

describe("Sync race: a late upload of an older copy of a session never replaces a newer one", () => {
  const H = (c) => c.repeat(64);
  const stored = async (t, email, id) => (await t.deps.blobs.get(`records/${createHash("sha256").update(email).digest("hex")}/${id}`))?.length;
  const days = async (t, s) => (await t.call("GET", "/v1/entries?from=2026-01-01&to=2026-12-31", null, s)).body.entries.map((e) => e.date).sort();
  test("a partial copy sent after the full one is a no-op, said so; the full record and its days stay", async () => {
    const t = make();
    const email = "race@example.com";
    const { ds, up } = await uploader(t, email);
    assert.equal((await up("S", 900, ["2026-03-01", "2026-03-02"], { head: H("b"), count: 10, last: "2026-03-02T10:00:00.000Z" })).status, 200);
    const late = await up("S", 300, ["2026-03-01"], { head: H("a"), count: 5, last: "2026-03-01T10:00:00.000Z" });
    assert.equal(late.status, 200);
    assert.equal(late.body.older, true, JSON.stringify(late.body));
    assert.equal(await stored(t, email, "S"), 900);
    assert.deepEqual(await days(t, ds), ["2026-03-01", "2026-03-02"]);
  });
  test("the same copy again is taken (sent again after a key change); more events are taken", async () => {
    const t = make();
    const email = "race2@example.com";
    const { up } = await uploader(t, email);
    await up("S", 900, ["2026-03-01"], { head: H("b"), count: 10, last: "2026-03-01T10:00:00.000Z" });
    const again = await up("S", 901, ["2026-03-01"], { head: H("b"), count: 10, last: "2026-03-01T10:00:00.000Z" });
    assert.ok(again.body.receipt && !again.body.older);
    assert.equal(await stored(t, email, "S"), 901);
    assert.ok((await up("S", 1200, ["2026-03-01"], { head: H("c"), count: 12, last: "2026-03-01T11:00:00.000Z" })).body.receipt);
    assert.equal(await stored(t, email, "S"), 1200);
  });
  test("as many events but another history: the one whose last event is later wins", async () => {
    const t = make();
    const email = "race3@example.com";
    const { up } = await uploader(t, email);
    await up("S", 900, ["2026-03-01"], { head: H("b"), count: 10, last: "2026-03-01T10:00:00.000Z" });
    assert.equal((await up("S", 800, ["2026-03-01"], { head: H("c"), count: 10, last: "2026-03-01T09:00:00.000Z" })).body.older, true);
    assert.equal(await stored(t, email, "S"), 900);
    assert.ok((await up("S", 700, ["2026-03-01"], { head: H("d"), count: 10, last: "2026-03-01T11:00:00.000Z" })).body.receipt);
    assert.equal(await stored(t, email, "S"), 700);
  });
  test("with nothing stored any more (records deleted by a new record key), any copy is taken", async () => {
    const t = make();
    const email = "race4@example.com";
    const { up } = await uploader(t, email);
    await up("S", 900, ["2026-03-01"], { head: H("b"), count: 10, last: "2026-03-01T10:00:00.000Z" });
    await t.deps.blobs.removeAll(`records/${createHash("sha256").update(email).digest("hex")}/`);
    assert.ok((await up("S", 300, ["2026-03-01"], { head: H("a"), count: 5, last: "2026-03-01T09:00:00.000Z" })).body.receipt);
    assert.equal(await stored(t, email, "S"), 300);
  });
  test("a count that isn't a whole number is refused", async () => {
    const t = make();
    const { up } = await uploader(t, "race5@example.com");
    for (const count of [-1, 1.5, "7", 1e12]) assert.equal((await up("S", 10, ["2026-03-01"], { head: H("b"), count })).status, 400, String(count));
  });
});
