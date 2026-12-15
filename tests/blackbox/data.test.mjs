// Your data: downloading it, deleting the account, what goes 90 days after a plan ends, and the
// owner's alert when the daily run fails for an account.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page, planTokenOf, sessionOf, signIn, startPlan, siteSessionOf, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const HOUR = 3600e3, DAY = 24 * HOUR;
const OWNER = "owner@workstub.test"; // the fake server's ALERT_EMAIL
const sha = (s) => createHash("sha256").update(s).digest("hex");
const kept = async () => (await server.fake("/fake/store")).json();
const blobs = async () => (await server.fake("/fake/blobs")).json();
const schedule = async () => (await server.fake("/fake/schedule")).json();
const session = (u) => siteSessionOf(server, u); // signed in on the site

// The day a time falls on here, as the session's entries are dated (the computer's zone).
const dayOf = (ms) => new Date(ms).toLocaleDateString("en-CA");

// A paying user with a client, a synced session and an API key. Returns what's kept for them.
// The session: 50 minutes ending 70 minutes ago, or an hour before midnight when that would cross
// it, so it is one entry on one day; before 01:10 that day is yesterday.
async function payingUser(email) {
  const u = user(server);
  let start = server.now().getTime() - 2 * HOUR;
  const midnight = new Date(start + 50 * 60e3).setHours(0, 0, 0, 0);
  if (start < midnight) start = midnight - HOUR;
  u.record({ id: "d1", cwd: u.work("acme"), start, minutes: 50, files: ["a.ts"] });
  u.ws("assign", "latest", "acme");
  const synced = await signIn(server, u, email);
  assert.match(synced.out, /Sent 1 session/, synced.out);
  const api = accountApi(server, u);
  assert.equal((await api("PUT", "/v1/clients/acme", { rate: 90, email: "billing@acme.test", cycle: "month" })).status, 200);
  assert.equal((await api("PATCH", "/v1/settings", { name: "Dana Wu" })).status, 200);
  await startPlan(server, u);
  const key = await server.api("POST", "/api/apikeys", { name: "MCP" }, await session(u));
  assert.equal(key.status, 200, JSON.stringify(key.body));
  return { u, key: key.body.key, h: sha(email), day: dayOf(start) };
}

// Everything kept for one account: its store items, encrypted records, API keys and its place in the daily run.
async function heldFor(email, h) {
  const s = await kept();
  const keyIds = s[`keys#${h}`]?.ids || [];
  return {
    // Sign-in bookkeeping isn't the account's data: rate counters, the deletion's mark, and the
    // first sign-in's mark (signup#, server/pings.mjs: a sign-in after deletion is a new signup).
    items: Object.keys(s).filter((k) => k.includes(h) && !k.startsWith("rate#") && !k.startsWith("deleted#") && !k.startsWith("signup#")).sort(),
    apikeys: Object.entries(s).filter(([k, v]) => k.startsWith("apikey#") && (v.email === email || keyIds.includes(k.slice(7)))).map(([k]) => k),
    records: (await blobs()).filter((b) => b.key.startsWith(`records/${h}/`)).length,
    listed: (s.accounts?.set || []).includes(email),
  };
}
const nothing = { items: [], apikeys: [], records: 0, listed: false };

test("the download has the readable data and no secrets", async () => {
  const email = "dana@example.com";
  const { u, key, h } = await payingUser(email);
  assert.equal((await server.api("GET", "/api/account/export")).status, 401);
  const plan = await planTokenOf(server, u);
  assert.equal((await server.api("GET", "/api/account/export", null, plan)).status, 401, "signed in on the site, not a plan token");
  const r = await server.api("GET", "/api/account/export", null, await session(u));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = r.body;
  assert.equal(d.email, email);
  assert.equal(d.settings.from, "Dana Wu");
  assert.equal(d.clients.acme.rate, 90);
  assert.equal(d.clients.acme.email, "billing@acme.test");
  assert.equal(d.entries.length, 1);
  assert.equal(d.entries[0].session, "claude-code-d1");
  assert.ok(Object.keys(d.assignments).length);
  assert.equal(Object.values(d.devices).length, 1);
  assert.match(Object.values(d.devices)[0].public, /^[\w-]{43}$/);
  assert.deepEqual(d.apiKeys.map((k) => k.name), ["MCP"]);
  assert.equal(d.records.items.length, 1);
  assert.equal(d.records.items[0].session, "claude-code-d1");
  assert.ok(d.records.items[0].bytes > 100);
  assert.match(d.records.note, /encrypted with your record key/);
  assert.match(d.records.note, /workstub/);
  for (const k of ["edits", "manual", "documents", "ledger"]) assert.ok(k in d, k);

  const text = JSON.stringify(d);
  const secret = key.split("_").slice(2).join("_"); // base64url: the secret itself can hold "_"
  const s = await kept();
  for (const [what, v] of [["the key's secret", secret], ["the key's hash", sha(secret)], ["the key's id hash", s[`apikey#${key.split("_")[1]}`].hash], ...Object.values(s[`acct#${h}`].devices).map((d) => ["a computer's record key fingerprint", d.keyfp])]) { assert.ok(v, what); assert.ok(!text.includes(v), what); }
  assert.ok(!/"hash"|"keyfp"|"data"/.test(text), "no hashes, fingerprints or blobs");
});

test("deleting the account on the site needs the exact email, ends the plan and removes everything", async () => {
  const email = "rui@example.com";
  const { u, h } = await payingUser(email);
  assert.notDeepEqual(await heldFor(email, h), nothing);

  assert.equal((await server.api("POST", "/api/account/delete", { confirm: "someone@example.com" }, await session(u))).status, 400);
  assert.equal((await server.api("POST", "/api/account/delete", { confirm: email })).status, 401);

  const p = await page({ width: 390 });
  await p.goto(server.url + "/account");
  await p.fill("#email", email);
  await p.getByRole("button", { name: "Send code" }).click();
  await p.waitForSelector("#code:visible");
  await p.fill("#code", (await (await server.fake("/fake/mail?to=" + email)).json()).code);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForURL(/\/app$/);
  await p.goto(server.url + "/app#settings/account");
  await p.waitForSelector("#plan-title:has-text('Professional')");
  // A phone: back to Settings' index, then Data & privacy.
  await p.click("#set-back");
  await p.locator(".setnav").getByRole("link", { name: /Data/ }).click();

  const download = p.waitForEvent("download");
  await p.getByRole("button", { name: "Download your data" }).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), "workstub-data.json");
  const saved = JSON.parse(readFileSync(await file.path(), "utf8"));
  assert.equal(saved.entries.length, 1);
  assert.equal(saved.clients.acme.rate, 90);

  await p.getByRole("button", { name: "Delete account" }).click();
  assert.match(await p.textContent("#del-form"), /cancels Workstub Professional.*can't be undone/s);
  await p.fill("#del-email", "RUI@example.co");
  await p.getByRole("button", { name: "Delete everything" }).click();
  await p.waitForSelector("#del-err:has-text('Type your email')");
  assert.notDeepEqual(await heldFor(email, h), nothing, "nothing deleted on a wrong email");
  await p.fill("#del-email", " RUI@example.com ");
  await p.getByRole("button", { name: "Delete everything" }).click();
  await p.waitForSelector("text=are deleted");
  await p.waitForSelector("#email:visible");
  assert.deepEqual(p.errors, ["Failed to load resource: the server responded with a status of 400 (Bad Request)"]);
  await p.close();

  assert.deepEqual(await heldFor(email, h), nothing);
  assert.equal((await server.api("GET", "/api/plan", null, await siteSessionOf(server, u, { fresh: true }))).body.plan, null, "the plan is cancelled now (signed in again: the old session ended with the account)");
  // The computer still holds its sign-in from before; it no longer works, and nothing comes back.
  const r = u.ws("sync");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /account was deleted/);
  assert.deepEqual(await heldFor(email, h), nothing);
});

test("a daily run with a failing account emails the owner once, without customer addresses", async () => {
  const email = "mo@example.com";
  const { h } = await payingUser(email);
  const before = (await (await server.fake("/fake/sent?to=" + OWNER)).json()).length;
  await server.fake("/fake/fail?email=" + encodeURIComponent(email));
  const out = await schedule();
  assert.equal(out.failed, 1);
  const alerts = await (await server.fake("/fake/sent?to=" + OWNER)).json();
  assert.equal(alerts.length, before + 1);
  assert.match(alerts.at(-1).subject, /1 account failed/);
  const { text } = await (await server.fake("/fake/mail?to=" + OWNER)).json();
  assert.match(text, new RegExp(`${h.slice(0, 8)}: Stripe refused the request for <address>`));
  assert.match(text, /1 failed/);
  assert.ok(!/[\w.-]+@[\w.-]+\.\w+/.test(text), "no email address in the alert");

  await server.fake("/fake/fail?off=1&email=" + encodeURIComponent(email));
  assert.equal((await schedule()).failed, 0);
  assert.equal((await (await server.fake("/fake/sent?to=" + OWNER)).json()).length, before + 1, "no alert when nothing fails");
});

test("a plan that starts again before 90 days keeps everything", async () => {
  const email = "ines@example.com";
  const { u, h } = await payingUser(email);
  const cancel = async () => {
    const manage = (await server.api("POST", "/api/portal", null, await session(u))).body.url;
    assert.equal((await fetch(manage, { redirect: "manual" })).status, 303);
  };
  await cancel();
  await schedule();
  assert.ok((await kept())[`acct#${h}`].lapsed, "the plan's end is noted");
  await server.advance(60 * DAY);
  await startPlan(server, u);
  await schedule();
  assert.equal((await kept())[`acct#${h}`].lapsed, undefined, "a plan again clears it");
  await cancel();
  await server.advance(1 * DAY);
  await schedule();
  await server.advance(60 * DAY); // 121 days since the first end, 60 since the second
  await schedule();
  const held = await heldFor(email, h);
  assert.ok(held.listed && held.records === 1 && held.apikeys.length === 1 && held.items.some((k) => k.startsWith("entries#")), JSON.stringify(held));
});

test("90 days after a plan ends, what only Professional made goes; the records stay and sync goes on free", async () => {
  const email = "theo@example.com";
  const { u, h, day } = await payingUser(email);
  assert.equal((await accountApi(server, u)("POST", "/v1/documents", { client: "acme", from: day, to: day, make: ["timesheet"] })).status, 200);
  const before = await heldFor(email, h);
  assert.ok(before.listed && before.records === 1 && before.apikeys.length === 1, JSON.stringify(before));
  // No oauth-grants: the helper signs in with scope device, which makes no MCP connection.
  assert.deepEqual(before.items.sort(), [`acct#${h}`, `entries#${h}#${day.slice(0, 7)}`, `keys#${h}`].sort());
  assert.equal((await kept())[`acct#${h}`].documents.length, 1);
  await fetch((await server.api("POST", "/api/portal", null, await session(u))).body.url, { redirect: "manual" });

  await schedule();
  await server.advance(89 * DAY);
  await schedule();
  assert.equal((await kept())[`acct#${h}`].documents.length, 1, "nothing deleted at 89 days");
  await server.advance(2 * DAY);
  assert.ok((await schedule()).deleted >= 1);
  assert.deepEqual(await heldFor(email, h), before, "records, entries, settings and API keys stay");
  assert.equal((await kept())[`acct#${h}`].documents, undefined, "the list of documents made is gone");
  assert.equal((await schedule()).deleted, 0, "nothing more to delete the next day");

  // Still a free account: new work syncs.
  await signIn(server, u, email);
  u.record({ id: "d2", cwd: u.work("acme"), start: server.now().getTime() - HOUR, minutes: 30 });
  // The hook started a sync in the background already; this one sends it or waits its turn.
  const r = u.ws("sync");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Sent 1 session|up to date/);
  assert.equal((await heldFor(email, h)).records, 2);
});
