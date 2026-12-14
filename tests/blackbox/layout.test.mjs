// How the signed-in pages look, checked in a real browser: what's hidden stays hidden, the
// header stops offering Professional to those who have it, and on a phone every table fits the
// screen with its dates on one line and its hours in view.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page as newPage, sessionOf, signIn, siteSessionOf, startPlan, startServer, user } from "./harness.mjs";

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
  for (const hook_event_name of ["SessionStart", "SessionEnd"]) pro.hook("claude-code", { session_id: "0730e771-4c1a-4b5e-9d1f-2a7e5c3b9f10", cwd: folder, transcript_path: chat, hook_event_name, source: "startup", reason: "exit" });
  assert.equal(pro.ws("assign", "claude-code-alpha", "Alderbrook Market").code, 0);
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
  if (u) await p.evaluate((s) => localStorage.setItem("ws-session", s), await siteSessionOf(server, u));
  return p;
}
const settle = (p) => p.waitForLoadState("networkidle");

// Every element with the hidden attribute is out of the layout (a display rule can't undo it).
const hiddenShown = (p) => p.evaluate(() => [...document.querySelectorAll("[hidden]")].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.id || e.outerHTML.slice(0, 80)));

test("a free account's page offers no plan to manage, and hidden things stay hidden", async () => {
  const p = await page(free, { width: 390 });
  await p.goto(server.url + "/account");
  await p.waitForSelector("#s-plan:not([hidden])");
  await settle(p);
  assert.equal(await p.isVisible("#manage"), false, "Manage or cancel is for a plan");
  assert.equal(await p.isVisible("[data-plan=pro]"), true);
  assert.deepEqual(await hiddenShown(p), []);
  await p.goto(server.url + "/app");
  await p.waitForSelector("#gate:not([hidden])");
  assert.deepEqual(await hiddenShown(p), []);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("the header offers Professional to free accounts, not to those who have it", async () => {
  const cta = async (p) => p.isVisible(".site-h .cta");
  const menu = async (p) => { await p.click(".more summary"); const v = await p.isVisible(".more-menu [data-track=trial_click]"); await p.click(".more summary"); return v; };
  for (const path of ["/account", "/app"]) {
    const f = await page(free, { width: 1280 });
    await f.goto(server.url + path); await settle(f);
    assert.equal(await cta(f), true, `free ${path}`);
    const p = await page(pro, { width: 1280 });
    await p.goto(server.url + path); await settle(p);
    assert.equal(await cta(p), false, `Professional ${path}`);
    const phone = await page(pro, { width: 390 });
    await phone.goto(server.url + path); await settle(phone);
    assert.equal(await menu(phone), false, `Professional ${path}, the phone's menu`);
    assert.deepEqual(await hiddenShown(p), []);
    for (const x of [f, p, phone]) { assert.deepEqual(x.errors, []); await x.close(); }
  }
});

// Inside main: cells and buttons that stick out of the screen or out of a box that clips them,
// tables wider than their box, and dates (2026-12-01) broken over two lines.
const problems = (p) => p.evaluate(() => {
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

for (const width of [390, 1280]) test(`at ${width}px the app's tables, the account and a checked document fit, dates on one line`, async () => {
  const p = await page(pro, { width });
  await p.goto(server.url + "/app#work");
  await p.locator("#w-rows tr").first().waitFor(); await settle(p);
  assert.deepEqual(await problems(p), [], "work");
  if (width === 390) {
    const hours = await inView(p, "#w-rows td.rec:not(:empty), #w-rows .hours input");
    assert.ok(hours.length >= 4 && hours.every(Boolean), "recorded and billed hours show on a phone");
  }
  await p.goto(server.url + "/app#make");
  await p.locator("#d-rows tr").first().waitFor(); await settle(p);
  assert.deepEqual(await problems(p), [], "make");
  if (width === 390) assert.ok((await inView(p, "#d-rows button")).every(Boolean), "Resend shows on a phone");
  await p.goto(server.url + "/app#settings");
  await p.locator("#s-chats tr").first().waitFor(); await settle(p);
  assert.deepEqual(await problems(p), [], "settings");
  await p.goto(server.url + "/account");
  await p.locator("#chat-list tr").first().waitFor(); await settle(p);
  assert.deepEqual(await problems(p), [], "account");
  await p.goto(server.url + "/verify");
  await p.setInputFiles("#file", { name: "invoice.pdf", mimeType: "application/pdf", buffer: invoice });
  await p.waitForSelector("#lines tr");
  assert.deepEqual(await problems(p), [], "verify");
  assert.deepEqual(p.errors, []);
  await p.close();
});
