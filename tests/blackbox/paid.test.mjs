import assert from "node:assert/strict";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { closeBrowser, page, signIn, startPlan, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const HOUR = 3600e3, DAY = 24 * HOUR;
const sent = async (to) => (await server.fake("/fake/sent?to=" + encodeURIComponent(to))).json();
const lastMail = async (to) => (await server.fake("/fake/mail?to=" + encodeURIComponent(to))).json();
// Moves everyone's clock to the next given weekday (0 Sunday) at the given local hour.
async function moveTo(weekday, hour) {
  const now = server.now(), d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() + (((weekday - d.getDay() + 7) % 7) || 7));
  await server.advance(d - now);
}
const files = (u, client, doc) => readdirSync(join(u.out, client, doc)).map((f) => join(u.out, client, doc, f));

test("a freelancer records work, starts Professional, gets scheduled documents, and the client gets a verifiable copy after review", async () => {
  await moveTo(3, 15); // a Wednesday afternoon: the work below falls inside this week
  const u = user(server);
  const app = u.work("northwind/app");
  const t = server.now().getTime();
  u.record({ id: "s1", cwd: app, start: t - 4 * HOUR, minutes: 60, files: ["src/pay.ts"] });
  u.record({ id: "s2", cwd: app, start: t - 2.5 * HOUR, minutes: 45, files: ["api/export.py"] });
  const added = u.ws("client", "add", "northwind", join(u.dir, "work/northwind"), "--rate", "110", "--email", "billing@northwind.test", "--send-to-client", "--timesheet", "week", "--report", "week", "--invoice", "week");
  assert.equal(added.code, 0, added.out);
  assert.match(added.out, /110\/h/);
  assert.match(added.out, /to you and to billing@northwind\.test after 48 hours/);
  assert.match(u.ws("setup", "--from", "Lena Ortiz").out, /Lena Ortiz/);
  const log = u.ws("log").out;
  const id = /(s_[0-9a-f]{6})/.exec(log)[1];
  u.ws("summary", id, "Fixed duplicate charges on retry");

  // Before paying: delivery needs sign-in, then a plan.
  assert.match(u.ws("deliver").out, /Sign in first/);
  assert.match((await signIn(server, u, "lena@example.com")).out, /Signed in as lena@example.com/);
  assert.match(u.ws("plan").out, /no plan/);
  const unpaid = u.ws("deliver");
  assert.equal(unpaid.code, 1);
  assert.match(unpaid.out, /needs a paid plan/);
  assert.match(u.ws("make", "northwind", "invoice", "--email").out, /needs Workstamp Professional/);

  await startPlan(server, u);
  assert.match(u.ws("plan").out, /Workstamp Professional, free until \d{4}-\d\d-\d\d/);

  // Nothing is due until the week ends; then one delivery reaches the contractor.
  assert.doesNotMatch(u.ws("status").out, /due now/);
  assert.doesNotMatch(u.ws("deliver").out, /emailed/);
  await server.advance(6 * DAY); // next Tuesday
  assert.match(u.ws("status").out, /timesheet: every week, 1 due now/);
  const d = u.ws("deliver");
  assert.equal(d.code, 0, d.out);
  assert.match(d.out, /northwind: invoice for /);
  assert.match(d.out, /emailed to lena@example\.com/);

  const deliveries = (await sent("lena@example.com")).filter((m) => /northwind/.test(m.subject));
  assert.equal(deliveries.length, 1);
  const names = deliveries[0].attachments;
  assert.ok(names.some((n) => /^timesheet-.*\.xlsx$/.test(n)), names.join());
  assert.ok(names.some((n) => /^report-.*\.pdf$/.test(n)), names.join());
  assert.ok(names.some((n) => /^invoice-.*\.pdf$/.test(n)), names.join());
  assert.ok(!names.some((n) => n.endsWith(".json")));
  const link = /(http\S+\/v\/\S+)/.exec((await lastMail("lena@example.com")).text)[1];
  assert.match(link, /\/v\/[A-Za-z0-9_-]+#[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(await sent("billing@northwind.test"), [], "the client waits for the review");

  // Running again sends nothing twice.
  u.ws("deliver");
  assert.equal((await sent("lena@example.com")).filter((m) => /northwind/.test(m.subject)).length, 1);
  assert.deepEqual(await sent("billing@northwind.test"), []);

  const file = files(u, "northwind", "invoice").find((f) => f.endsWith(".json"));
  const ok = u.ws("verify", file);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /stamped by Workstamp/);

  // The contractor opens the client link.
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
  const edited = file.replace(".json", "-edited.json");
  writeFileSync(edited, readFileSync(file, "utf8").replace(/"total": (\d+)/, (_, n) => `"total": ${Number(n) + 1000}`));
  const bad = u.ws("verify", edited);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /changed after it was stamped/);

  // During the review the contractor changes one entry's hours; after 48 hours the client gets
  // documents made again with that change, sent in the contractor's name.
  const entry = new RegExp(`(\\d{4}-\\d\\d-\\d\\d)  ${id}`).exec(u.ws("hours", "northwind", "--period", "last").out);
  assert.ok(entry, "the session is listed in last period's hours");
  assert.match(u.ws("hours", "northwind", id, entry[1], "3").out, /3 billable hours/);
  await server.advance(47 * HOUR);
  u.ws("deliver");
  assert.deepEqual(await sent("billing@northwind.test"), [], "not before 48 hours");
  await server.advance(2 * HOUR);
  const later = u.ws("deliver");
  assert.match(later.out, /sent to billing@northwind\.test/);
  const toClient = await sent("billing@northwind.test");
  assert.equal(toClient.length, 1);
  assert.equal(toClient[0].cc, "lena@example.com");
  assert.equal(toClient[0].replyTo, "lena@example.com");
  assert.match(toClient[0].subject, /^Lena Ortiz: /);
  assert.deepEqual([...toClient[0].attachments].sort(), [...names].sort());
  assert.ok((await sent("lena@example.com")).some((m) => m.copyOf === "billing@northwind.test"));
  const remade = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(remade.lines.find((l) => l.session === id).hours, 3);
  assert.equal(u.ws("verify", file).code, 0);
  u.ws("deliver");
  assert.equal((await sent("billing@northwind.test")).length, 1, "the client copy goes once");

  // The client's link shows the changed hours, verified.
  const clientLink = /(http\S+\/v\/\S+)/.exec((await lastMail("billing@northwind.test")).text)[1];
  await p.goto(clientLink);
  await p.waitForSelector("#out[data-state]");
  assert.equal(await p.getAttribute("#out", "data-state"), "ok");
  assert.match(await p.textContent("#out"), /\$330\.00/);

  // Changing the stored copy on the server is caught.
  await server.fake("/fake/tamper?id=" + /\/v\/([^#]+)/.exec(clientLink)[1]);
  await p.goto("about:blank");
  await p.goto(clientLink);
  await p.waitForSelector("#out[data-state]");
  assert.equal(await p.getAttribute("#out", "data-state"), "error");
  assert.match(await p.textContent("#out"), /couldn't be decrypted/);

  // Editing a local record after invoicing is caught.
  const recs = join(u.env.WORKSTAMP_HOME, "records");
  for (const month of readdirSync(recs)) for (const f of readdirSync(join(recs, month))) {
    const rec = join(recs, month, f);
    writeFileSync(rec, readFileSync(rec, "utf8").replace("src/pay.ts", "src/other.ts").replace("api/export.py", "api/other.py"));
  }
  assert.equal(u.ws("verify", file).code, 1);
  await p.close();
});

test("plans end: cancel in the portal, and once the plan lapses paid commands stop; a second start has no free month", async () => {
  await moveTo(3, 15);
  const u = user(server);
  const dir = u.work("acme");
  u.record({ id: "t1", cwd: dir, start: server.now().getTime() - 2 * HOUR, minutes: 40, files: ["a.ts"] });
  u.ws("client", "add", "acme", dir);
  u.ws("setup", "--from", "Sam");
  await signIn(server, u, "sam@example.com");
  await startPlan(server, u);
  assert.match(u.ws("plan").out, /free until/);
  assert.match(u.ws("plan", "--start").out, /already have a plan/);
  const made = u.ws("make", "acme", "timesheet", "--email");
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /emailed to sam@example\.com/);

  const manage = /https?:\/\/\S+/.exec(u.ws("plan", "--manage").out)[0];
  assert.equal((await fetch(manage, { redirect: "manual" })).status, 303);
  await server.advance(2 * DAY); // past the day a plan is trusted without asking the server
  const d = u.ws("deliver");
  assert.equal(d.code, 1);
  assert.match(d.out, /needs a paid plan/);
  assert.match(u.ws("make", "acme", "timesheet", "--email").out, /needs Workstamp Professional/);
  assert.match(u.ws("plan").out, /no plan/);
  assert.equal(u.ws("make", "acme", "timesheet").code, 0, "making documents by hand stays free");

  await startPlan(server, u);
  assert.match(u.ws("plan").out, /Workstamp Professional, active until/);
});

test("sign-in: wrong codes are limited, sessions expire", async () => {
  const u = user(server);
  u.ws("login", "kim@example.com");
  for (let i = 0; i < 5; i++) assert.match(u.ws("login", "--code", "000000").out, /isn't right/);
  assert.match(u.ws("login", "--code", "000000").out, /Too many wrong codes/);
  const real = (await lastMail("kim@example.com")).code;
  assert.notEqual(u.ws("login", "--code", real).code, 0, "a code must stop working after too many wrong tries");

  await signIn(server, u, "kim@example.com");
  assert.match(u.ws("login").out, /Signed in as kim@example.com/);
  assert.match(u.ws("plan").out, /no plan/);
  await server.advance(91 * DAY);
  assert.match(u.ws("plan").out, /Sign in first/);
  assert.match(u.ws("deliver").out, /Sign in first/);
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
