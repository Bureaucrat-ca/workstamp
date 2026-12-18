// How the signed-in pages look, checked in a real browser: what's hidden stays hidden, cards side
// by side are as tall, and at every width every table fits the screen with its dates on one line
// and, on a phone, its hours in view.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, idle, page as newPage, sessionOf, signIn, siteSession, siteSessionOf, startPlan, startServer, testFontGaps, user } from "./harness.mjs";

let server, pro, free, invoice;
const day = (d) => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), d, 10); };
const isoDay = (d) => { const x = day(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };

before(async () => {
  server = await startServer();
  // Professional: a long client name, recorded and hand-added work, a kept chat, documents made.
  pro = user(server);
  const folder = pro.work("alder");
  pro.record({ id: "alpha", cwd: folder, start: day(1), minutes: 50, files: ["src/cart.ts"] });
  pro.record({ id: "beta", cwd: folder, start: day(2), minutes: 95, files: ["src/api.ts"] });
  const chat = join(pro.dir, "chat.jsonl");
  writeFileSync(chat, JSON.stringify({ type: "user", message: "hello" }) + "\n");
  pro.hooks("claude-code", ["SessionStart", "UserPromptSubmit", "SessionEnd"].map((hook_event_name) => ({ session_id: "0730e771-4c1a-4b5e-9d1f-2a7e5c3b9f10", cwd: folder, transcript_path: chat, hook_event_name, source: "startup", reason: "exit", prompt: "x" })));
  assert.equal(pro.ws("assign", "claude-code-alpha", "Alderbrook Market").code, 0);
  assert.equal(pro.ws("assign", "--folder", "Alderbrook Market", "--cwd", folder).code, 0);
  await signIn(server, pro, "maya@example.com");
  const api = accountApi(server, pro);
  assert.equal((await api("PUT", "/v1/clients/Alderbrook%20Market", { rate: 100 })).status, 200);
  await startPlan(server, pro);
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: true, name: "Maya Lindqvist" })).status, 200);
  assert.equal(pro.ws("sync").code, 0);
  assert.equal((await api("POST", "/v1/entries", { client: "Alderbrook Market", date: isoDay(3), hours: 1, description: "Planning call for the holiday sale" })).status, 200);
  const made = await api("POST", "/v1/documents", { client: "Alderbrook Market", from: isoDay(1), to: isoDay(28), send: "me" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  invoice = Buffer.from(made.body.files.find((f) => /^invoice.*\.pdf$/.test(f.name)).data, "base64");
  free = user(server);
  await signIn(server, free, "alex@example.com");
});
after(async () => { server.stop(); await closeBrowser(); });

async function page(u, opts) {
  const p = await newPage(opts);
  await p.goto(server.url + "/contact");
  await p.evaluate(() => localStorage.setItem("ws-consent", "no"));
  if (u) await p.evaluate((s) => localStorage.setItem("ws-session", s), await siteSessionOf(server, u));
  return p;
}
// After a hash change networkidle doesn't wait for anything: wait for the app itself.
const settle = idle;

// Every element with the hidden attribute is out of the layout (a display rule can't undo it).
const hiddenShown = (p) => p.evaluate(() => [...document.querySelectorAll("[hidden]")].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.id || e.outerHTML.slice(0, 80)));

test("a free account's pages offer no plan to manage, and hidden things stay hidden", async () => {
  const p = await page(free, { width: 390 });
  for (const path of ["/app", "/app#settings/account", "/app#settings/connections", "/app#settings/data"]) {
    await p.goto(server.url + path);
    await p.waitForSelector("[data-view]:not([hidden])");
    await settle(p);
    assert.deepEqual(await hiddenShown(p), [], path);
  }
  assert.equal(await p.isVisible("#manage"), false, "Manage or cancel is for a plan");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("cards side by side are as tall as each other", async () => {
  // An account with no computer yet, so both cards show.
  const p = await page(null, { width: 1280 });
  await p.evaluate((s) => localStorage.setItem("ws-session", s), await siteSession(server, "web-only@example.com"));
  await p.goto(server.url + "/app");
  await p.waitForSelector("[data-view=home]:not([hidden])");
  const heights = await p.$$eval("[data-view=home] .split.even > .card", (cs) => cs.map((c) => Math.round(c.getBoundingClientRect().height)));
  assert.equal(heights.length, 2);
  assert.equal(heights[0], heights[1]);
  await p.close();
});

// Inside main: cells and buttons that stick out of the screen or out of a box that clips them,
// tables wider than their box, and dates (2026-12-01) broken over two lines.
const problems = async (p) => [...await layoutProblems(p), ...await testFontGaps(p)];
const layoutProblems = (p) => p.evaluate(() => {
  const out = [];
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""} "${(e.textContent || e.value || e.getAttribute("aria-label") || "").trim().slice(0, 40)}"`;
  for (const e of document.querySelectorAll("main td, main th, main button, main input, main select")) {
    const r = e.getBoundingClientRect();
    if (!r.width || getComputedStyle(e).visibility === "hidden" || e.closest(".trap, .vh")) continue;
    if (e.closest("thead") && e.closest("thead").getBoundingClientRect().width <= 1) continue; // read out, not shown
    if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`off the screen: ${name(e)}`);
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowX === "visible") continue;
      const b = a.getBoundingClientRect();
      if (r.left < b.left - 0.5 || r.right > b.right + 0.5) { out.push(`clipped: ${name(e)}`); break; }
    }
  }
  for (const s of document.querySelectorAll("main .scroll")) if (s.scrollWidth > s.clientWidth + 1) out.push(`scrolls sideways: ${name(s.querySelector("table") || s)}`);
  const walk = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) for (const m of n.data.matchAll(/\d{4}-\d{2}-\d{2}/g)) {
    if (!n.parentElement.getClientRects().length) continue;
    const range = document.createRange(); range.setStart(n, m.index); range.setEnd(n, m.index + 10);
    const tops = new Set([...range.getClientRects()].filter((x) => x.width).map((x) => Math.round(x.top)));
    if (tops.size > 1) out.push(`date broken: ${m[0]} in ${name(n.parentElement)}`);
  }
  return out;
});
const inView = (p, sel) => p.$$eval(sel, (es) => es.map((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5; }));

// Every screen at every width: nothing sticks out, nothing scrolls the page sideways, dates whole,
// and on a phone the columns that matter (hours, Resend, Open) in view.
const SCREENS = [
  ["/app#overview", "#ready li"], ["/app#overview/analytics", "#n-body svg.chart"], ["/app#overview/analytics/time", "#n-body svg.chart"], ["/app#overview/analytics/clients", "#n-cycle article"], ["/app#work", "#w-cal button"], ["/app#work/list", "#w-rows tr"], ["/app#documents", "#d-rows tr"], ["/app#make", "#m-rows tr"], ["/app#clients", "#c-rows tr"],
  ["/app#clients/Alderbrook%20Market", "#cl-form form"], ["/app#settings/business", "#s-biz [data-rows] button"], ["/app#settings/account", "#plan-title:not(:empty)"],
  ["/app#settings/connections", "#key-list li"], ["/app#settings/data", "#chat-list tr"], ["/app#settings/preferences", "#s-hide"],
];
for (const width of [390, 768, 1280, 1440]) test(`at ${width}px every screen of the app, and a checked document, fits, dates on one line`, async () => {
  const p = await page(pro, { width });
  for (const [path, ready] of SCREENS) {
    await p.goto(server.url + path);
    await p.locator(ready).first().waitFor(); await settle(p);
    assert.deepEqual(await problems(p), [], path);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${path} scrolls sideways`);
  }
  if (width === 390) {
    await p.goto(server.url + "/app#work/list");
    await p.locator("#w-rows tr").first().waitFor(); await settle(p);
    const hours = await inView(p, "#w-rows td.c-rec:not(:empty), #w-rows td.c-billed");
    assert.ok(hours.length >= 4 && hours.every(Boolean), "recorded and billed hours show on a phone");
    await p.goto(server.url + "/app#documents");
    await p.locator("#d-rows tr").first().waitFor(); await settle(p);
    assert.ok((await inView(p, "#d-rows button")).every(Boolean), "Resend shows on a phone");
  }
  await p.goto(server.url + "/verify");
  await p.setInputFiles("#file", { name: "invoice.pdf", mimeType: "application/pdf", buffer: invoice });
  await p.waitForSelector("#lines tr"); await settle(p);
  assert.deepEqual(await problems(p), [], "verify");
  assert.deepEqual(p.errors, []);
  await p.close();
});
