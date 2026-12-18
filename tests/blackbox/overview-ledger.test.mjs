// The Overview as a ledger's summary, on the demo workspace (tests/demo): the week, work by
// client, recent work and the figures each lead to the work they count; what the account knows of
// the recording; and a new account's start.
import "../tmp.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, idle, page as newPage, signIn, siteSessionOf, startPlan, startServer, user } from "./harness.mjs";
import { seedDemo } from "../demo/seed.mjs";
import { demo } from "../demo/dataset.mjs";

let server, u, empty;
const pad = (n) => String(n).padStart(2, "0"), now = new Date();
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
before(async () => {
  server = await startServer();
  u = user(server);
  await seedDemo(server, u, { month: today.slice(0, 7), through: now.getDate() });
  empty = user(server);
  await signIn(server, empty, "new@example.com");
  await startPlan(server, empty);
});
after(async () => { server.stop(); await closeBrowser(); });

async function open(who, width, hash = "#overview") {
  const p = await newPage({ width });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { sessionStorage.clear(); localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, await siteSessionOf(server, who));
  await p.goto(server.url + "/app" + hash);
  return p;
}
const ready = (p) => p.waitForFunction(() => !document.querySelector("#o-body").hidden && document.querySelector("#o-week-chart svg") && document.querySelector("#o-recent-rows h3"));

test("the week: seven days, today marked, each day leads to its work; earlier weeks, never later ones", async () => {
  const p = await open(u, 1280);
  await ready(p);
  const links = await p.$$eval("#o-week-chart a", (as) => as.map((a) => a.getAttribute("href")));
  assert.equal(links.length, 7);
  assert.ok(links.includes(`#work/${today}`), links.join());
  assert.equal(await p.locator("#o-week-chart .tick.now").count(), 1);
  assert.equal(await p.isDisabled("#o-week-next"), true);
  await p.click("#o-week-prev");
  await p.waitForFunction(() => /^Week of/.test(document.querySelector("#o-week-h").textContent));
  assert.equal(await p.locator("#o-week-chart .tick.now").count(), 0);
  await p.locator(`#o-week-chart a`).first().click();
  await p.waitForFunction(() => /^#work\/\d{4}-\d{2}-\d{2}$/.test(location.hash) && document.querySelector("#w-cal [aria-pressed=true]"));
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("work by client: recorded and billable per client, unassigned work apart; a client leads to its work", async () => {
  const p = await open(u, 1280);
  await ready(p);
  const rows = await p.$$eval("#o-cl-rows li", (li) => li.map((x) => x.textContent));
  assert.ok(rows.some((r) => /^Acme Systems[\d.]+ h/.test(r) && /billable/.test(r)), rows.join("\n"));
  const ask = demo(today.slice(0, 7), { through: now.getDate() }).sessions.filter((x) => !x.client).length;
  assert.equal(rows.some((r) => r === `Unassigned${ask} session${ask === 1 ? "" : "s"}`), ask > 0, rows.join("\n"));
  await p.locator("#o-cl-rows a", { hasText: "Acme Systems" }).click();
  await p.waitForFunction(() => location.hash.startsWith("#work") && document.querySelector("#w-client").value === "Acme Systems" && document.querySelector("#w-cal [data-date]"));
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("recent work: by day, newest first, each with its source; an entry opens its screen, a day its work", async () => {
  const p = await open(u, 390);
  await ready(p);
  const days = await p.$$eval("#o-recent-rows h3 a", (as) => as.map((a) => a.getAttribute("href")));
  assert.deepEqual(days, [...days].sort().reverse(), "newest first");
  const text = await p.textContent("#o-recent-rows");
  assert.match(text, /Claude Code|Codex|Added by hand/);
  assert.doesNotMatch(text, /\b[0-9a-f]{8,}\b/, "no session ids");
  await p.locator("#o-recent-rows a.e").first().click();
  await p.waitForFunction(() => location.hash.startsWith("#entry/") && !document.querySelector("[data-view=entry]").hidden && !document.querySelector("#e-form").hidden);
  assert.ok((await p.inputValue("#e-desc")).length > 5);
  await p.goBack();
  await ready(p);
  await p.locator("#o-recent-rows h3 a").first().click();
  await p.waitForFunction((d) => location.hash === d && document.querySelectorAll("#w-day-rows tr").length > 0, days[0]);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("the figures lead to their work: unbilled to billable work on no invoice, today to today", async () => {
  const p = await open(u, 1280);
  await ready(p);
  await p.locator("#o-amounts a").click();
  await p.waitForFunction(() => location.hash === "#work/list" && document.querySelector("#w-status").value === "billable" && document.querySelectorAll("#w-rows tr").length > 0);
  await p.goto(server.url + "/app#overview"); await ready(p);
  await p.getByRole("link", { name: "Days worked" }).or(p.locator("#o-facts a[href='#overview/analytics/time']")).first().click();
  await p.waitForFunction(() => location.hash === "#overview/analytics/time");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("on a phone, the period's figures that share a line share its baseline, links or not", async () => {
  for (const width of [360, 390, 430]) {
    const p = await open(u, width);
    await ready(p);
    const items = await p.$$eval("#o-facts > div", (ds) => ds.map((d) => {
      const r = document.createRange(); r.selectNodeContents(d.querySelector("dt"));
      const t = r.getBoundingClientRect(), box = d.getBoundingClientRect();
      return { name: d.querySelector("dt").textContent, top: box.top, bottom: box.bottom, text: Math.round(t.bottom) };
    }));
    for (const a of items) for (const b of items) if (a !== b && a.top < b.bottom - 4 && b.top < a.bottom - 4)
      assert.ok(Math.abs(a.text - b.text) <= 1, `${width}px: ${a.name} ${a.text} vs ${b.name} ${b.text}`);
    await p.close();
  }
});

test("the recording: computers connected and the latest session received, nothing claimed beyond", async () => {
  const p = await open(u, 1280);
  await ready(p);
  const status = await p.textContent("#o-status");
  assert.match(status, /1 computer connected/);
  assert.match(status, /Latest session received: \w{3} \d+, /);
  assert.doesNotMatch(status, /normally|healthy|ok\b/i);
  await p.close();
});

test("a new account: no empty dashboard; the way to start, with how many computers are connected", async () => {
  const p = await open(empty, 390);
  await p.waitForFunction(() => !document.querySelector("#o-start").hidden);
  assert.equal(await p.isVisible("#o-body"), false);
  const text = await p.textContent("#o-start");
  assert.match(text, /Install the plugin/);
  assert.match(text, /Import my past sessions/);
  assert.match(await p.textContent("#o-start-status"), /computer/);
  assert.equal(await p.getByRole("link", { name: "Add work by hand" }).getAttribute("href"), "#work");
  assert.deepEqual(p.errors, []);
  await p.close();
});
