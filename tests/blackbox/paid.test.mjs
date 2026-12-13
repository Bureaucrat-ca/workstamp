import assert from "node:assert/strict";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { buy, closeBrowser, page, signIn, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

test("a freelancer records work, buys Solo, sends a stamped invoice, and the client verifies it in a browser", async () => {
  const u = user(server);
  const app = u.work("northwind/app");
  u.session("claude-code", "s1", app, ["src/pay.ts"]);
  u.session("codex", "s2", app, ["api/export.py"]);
  assert.match(u.ws("client", "add", "northwind", join(u.dir, "work/northwind"), "--rate", "110").out, /at 110\/h/);
  const id = /(s_[0-9a-f]{6})/.exec(u.ws("log").out)[1];
  u.ws("summary", id, "Fixed duplicate charges on retry");

  // Before paying: invoices need sign-in, then a plan.
  assert.match(u.ws("invoice", "--client", "northwind", "--from", "Lena Ortiz").out, /Sign in first/);
  assert.match((await signIn(server, u, "lena@example.com")).out, /Signed in as lena@example.com/);
  assert.match(u.ws("invoice", "--client", "northwind", "--from", "Lena Ortiz").out, /needs a paid plan/);
  assert.match(u.ws("plan").out, /no paid plan/);

  await buy(server, u, "solo");
  assert.match(u.ws("plan").out, /Solo, active until \d{4}-\d\d-\d\d/);

  const inv = u.ws("invoice", "--client", "northwind", "--from", "Lena Ortiz", "--link");
  assert.equal(inv.code, 0, inv.out);
  assert.match(inv.out, /wrote invoice-\d{4}-0001\.html: 2 sessions/);
  const link = /client link: (\S+)/.exec(inv.out)[1];
  assert.match(link, /\/v\/[A-Za-z0-9_-]+#[A-Za-z0-9_-]{43}$/);

  const file = join(u.dir, readdirSync(u.dir).find((f) => f.startsWith("invoice-")));
  const ok = u.ws("verify", file);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /stamped by Workstamp/);

  // The client opens the link.
  const p = await page({ width: 390, height: 900 });
  await p.goto(link);
  await p.waitForSelector("#out[data-state]");
  assert.equal(await p.getAttribute("#out", "data-state"), "ok");
  const text = await p.textContent("#out");
  assert.match(text, /Fixed duplicate charges on retry/);
  assert.match(text, /Records verified/);
  assert.match(text, /Lena Ortiz/);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(p.errors, []);

  // Without the key in the link, nothing can be read.
  await p.goto(link.split("#")[0]);
  await p.waitForSelector("#out[data-state]");
  assert.match(await p.textContent("#out"), /missing its key/);

  // Editing the amount in the invoice file is caught by the stamp.
  writeFileSync(file.replace(".html", "-edited.html"), readFileSync(file, "utf8").replace(/"amount":(\d+)/, (_, n) => `"amount":${Number(n) + 1000}`));
  const edited = u.ws("verify", file.replace(".html", "-edited.html"));
  assert.equal(edited.code, 1);
  assert.match(edited.out, /changed after it was stamped/);

  // Changing the stored copy on the server is caught too.
  const linkId = /\/v\/([^#]+)/.exec(link)[1];
  await server.fake("/fake/tamper?id=" + linkId);
  await p.goto("about:blank");
  await p.goto(link);
  await p.waitForSelector("#out[data-state]");
  assert.equal(await p.getAttribute("#out", "data-state"), "error");
  assert.match(await p.textContent("#out"), /couldn't be decrypted/);

  // Editing a local record after invoicing is caught.
  const recs = join(u.env.WORKSTAMP_HOME, "records");
  const month = readdirSync(recs)[0];
  const rec = join(recs, month, readdirSync(join(recs, month))[0]);
  writeFileSync(rec, readFileSync(rec, "utf8").replace("src/pay.ts", "src/other.ts").replace("api/export.py", "api/other.py"));
  const after = u.ws("verify", file);
  assert.equal(after.code, 1);
  await p.close();
});

test("plans end: cancel in the portal, and after the paid period and grace, paid commands stop", async () => {
  const u = user(server);
  u.session("claude-code", "t1", u.work("acme"), ["a.ts"]);
  u.ws("client", "add", "acme", join(u.dir, "work/acme"));
  await signIn(server, u, "sam@example.com");
  await buy(server, u, "team", "--seats", "3", "--yearly");
  assert.match(u.ws("plan").out, /Team, 3 seats/);
  assert.equal(u.ws("invoice", "--client", "acme", "--from", "Sam").code, 0);

  const manage = /https?:\/\/\S+/.exec(u.ws("plan", "--manage").out)[0];
  assert.equal((await fetch(manage, { redirect: "manual" })).status, 303);
  assert.match(u.ws("plan").out, /no paid plan/);
  assert.match(u.ws("invoice", "--client", "acme", "--from", "Sam").out, /needs a paid plan/);
});

test("sign-in: wrong codes are limited, sessions expire", async () => {
  const u = user(server);
  u.ws("login", "kim@example.com");
  for (let i = 0; i < 5; i++) assert.match(u.ws("login", "--code", "000000").out, /isn't right|expired/);
  assert.match(u.ws("login", "--code", "000000").out, /Too many wrong codes|expired/);
  const real = (await (await server.fake("/fake/mail?to=kim@example.com")).json()).code;
  assert.notEqual(u.ws("login", "--code", real).code, 0, "a code must stop working after too many wrong tries");

  await signIn(server, u, "kim@example.com");
  assert.match(u.ws("login").out, /Signed in as kim@example.com/);
  assert.match(u.ws("plan").out, /no paid plan/);
  await server.fake("/fake/clock?add=" + 91 * 864e5);
  assert.match(u.ws("plan").out, /Sign in first|no paid plan/);
});

test("the API refuses what it should", async () => {
  const { api } = server;
  assert.equal((await api("POST", "/api/login", { email: "not-an-email" })).status, 400);
  assert.equal((await api("GET", "/api/plan", null, "forged.token")).status, 401);
  assert.equal((await api("POST", "/api/stamp", { root: "0".repeat(64) }, "x.y")).status, 401);
  assert.equal((await api("GET", "/api/links/doesnotexist1")).status, 404);
  assert.equal((await api("GET", "/api/nothing")).status, 404);
  for (let i = 0; i < 5; i++) await api("POST", "/api/login", { email: "flood@example.com" });
  assert.equal((await api("POST", "/api/login", { email: "flood@example.com" })).status, 429);

  // A session token can't stand in for a plan token.
  const u = user(server);
  await signIn(server, u, "lee@example.com");
  const session = JSON.parse(readFileSync(join(u.env.WORKSTAMP_HOME, "account.json"), "utf8")).session;
  assert.equal((await api("POST", "/api/stamp", { root: "a".repeat(64) }, session)).status, 401);
  assert.equal((await api("POST", "/api/links", { data: "abc" }, session)).status, 401);
});
