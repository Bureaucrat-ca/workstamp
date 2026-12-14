// The server's defences, each from an attack found in an audit: the attack is run against the
// real handler (server/app.mjs on fakes) and must fail. One describe per finding.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { api, respond } from "../server/app.mjs";
import { installFakes } from "../server/fakes.mjs";

const SITE = "http://127.0.0.1:1";

// A server on fakes, counting store reads and every email sent.
export function make() {
  const { deps, page } = installFakes();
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
