// The Overview and its Analytics, in a real browser, in every state an account can be in
// (tests/blackbox/states.mjs) and at every width from 320 px: nothing sticks out of the screen or
// out of its box, money never overflows, the page never scrolls sideways, the last thing on a
// phone isn't hidden behind the tab bar, primary actions are 44 px, nothing reads NaN, Infinity or
// a percentage of recorded time, text keeps WCAG AA contrast in light and dark, and the browser's
// language (fr-CA, de-DE, en-IN, ja-JP) never leaks a foreign number format into the English page.
// Pixel comparisons are in tests/visual/ (local only: rasterising differs between machines).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, idle, page as newPage, startServer, testFontGaps } from "./harness.mjs";
import { PER_SERVER, STATES, seedState } from "./states.mjs";

//
// The tests are split over three files that node runs side by side (overview-*.test.mjs, each
// seeding only the accounts it uses), so CI's black-box job stays short: run(part) defines one.
const WIDTHS = [320, 360, 390, 430, 768, 1024, 1440];
const NAMES = Object.keys(STATES);
const PARTS = {
  "fit-a": { fits: NAMES.slice(0, 6), states: NAMES.slice(0, 6) },
  "fit-b": { fits: NAMES.slice(6), states: NAMES.slice(6) },
  rest: { fits: [], states: ["multi-client", "manual-only", "mixed", "hidden", "multi-currency"] },
};
const servers = [], seeded = {};
// A test that hangs fails within this, not at the job's timeout.
const T = { timeout: 60_000 };

export function run(part) {
const { fits, states } = PARTS[part];
before(async () => {
  for (let i = 0; i < states.length; i += PER_SERVER) {
    const server = await startServer();
    servers.push(server);
    for (const name of states.slice(i, i + PER_SERVER)) seeded[name] = { server, ...(await seedState(server, name)) };
  }
}, { timeout: 120_000 });
after(async () => { for (const s of servers) s.stop(); await closeBrowser(); });

async function signedIn(name, opts = {}) {
  const { server, session } = seeded[name];
  const p = await newPage({ width: 1440, ...opts });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, session);
  p.url0 = server.url;
  return p;
}
const ready = async (p, route) => {
  await p.goto(`${p.url0}/app#${route}`);
  await p.waitForFunction((r) => !document.querySelector(`[data-view=${r}]`)?.hidden && document.querySelector("#overview-main")?.getAttribute("aria-busy") !== "true" && document.querySelector("#analysis")?.getAttribute("aria-busy") !== "true", route === "overview" ? "overview" : "analytics");
  if (route !== "overview") await p.waitForFunction(() => !document.querySelector("#n-body").hidden);
  await idle(p);
};
// After a resize: the ResizeObserver redraws the charts, some in the frame after.
const frame = idle;

// What's wrong with the shown screen, as text (empty when nothing is).
const problems = async (p) => [...await layoutProblems(p), ...await testFontGaps(p)];
const layoutProblems = (p) => p.evaluate(() => {
  const out = [], W = innerWidth;
  const view = document.querySelector("[data-view]:not([hidden])");
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}.${[...e.classList].join(".")} "${(e.textContent || "").trim().slice(0, 30)}"`;
  // Shown: not hidden, not in a closed "Table", not a table head read out but not shown (phones).
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden" && !e.closest(".vh, details:not([open]) > :not(summary)") && !(e.closest("thead") && e.closest("thead").getBoundingClientRect().width <= 1); };
  if (document.documentElement.scrollWidth > W) out.push(`page scrolls sideways by ${document.documentElement.scrollWidth - W}px`);
  for (const e of view.querySelectorAll("*")) {
    if (!shown(e) || e.closest("svg") && e.tagName !== "svg") continue;
    const r = e.getBoundingClientRect();
    if (r.left < -0.5 || r.right > W + 0.5) out.push(`off the screen: ${name(e)}`);
    // Text (money above all) wider than its own box.
    if (e.children.length === 0 && e.textContent.trim() && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== "visible") out.push(`text overflows: ${name(e)}`);
    for (let a = e.parentElement; a && a !== view; a = a.parentElement) {
      if (getComputedStyle(a).overflowX === "visible") continue;
      const b = a.getBoundingClientRect();
      if (r.left < b.left - 0.5 || r.right > b.right + 0.5) { out.push(`clipped: ${name(e)} in ${name(a)}`); break; }
    }
  }
  // Money and hours inside their row or card.
  for (const e of view.querySelectorAll(".big, .rb-num b, .facts-row dd, .stats dd, .doc-end .num")) {
    if (!shown(e)) continue;
    const r = e.getBoundingClientRect(), box = e.closest(".hero-main, .hero-side, .rb, .ccard, .stats, .docrows li").getBoundingClientRect();
    if (r.right > box.right + 0.5 || r.left < box.left - 0.5) out.push(`money out of its box: ${name(e)}`);
  }
  // A figure on one line: no amount or number broken in the middle ("$298,000,000.0" / "0").
  for (const e of view.querySelectorAll(".big, .rb-num b, .facts-row dd, .stats dd, .doc-end .num, td.n")) {
    if (!shown(e)) continue;
    const range = document.createRange(); range.selectNodeContents(e);
    const lines = new Set([...range.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top)));
    if (lines.size > 1 && !/\s/.test(e.textContent.trim())) out.push(`figure broken over lines: ${name(e)}`);
  }
  // Charts inside their box, every label too.
  for (const svg of view.querySelectorAll("svg.chart")) {
    const b = svg.parentElement.getBoundingClientRect();
    for (const t of svg.querySelectorAll("text")) { const r = t.getBoundingClientRect(); if (r.width && (r.left < b.left - 1 || r.right > b.right + 1)) out.push(`chart label outside: "${t.textContent}"`); }
  }
  const text = view.innerText;
  for (const bad of [/NaN/, /Infinity/, /undefined/, /null\b/, /\d\s?%/, /per recorded hour/i]) if (bad.test(text)) out.push(`reads ${bad}`);
  // On a phone the fixed tab bar must not cover the last thing on the page.
  const bar = document.querySelector(".tabbar");
  if (bar && getComputedStyle(bar).display !== "none") {
    scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    const last = [...view.querySelectorAll("*")].filter((e) => shown(e) && !e.closest("svg")).at(-1);
    if (last && last.getBoundingClientRect().bottom > bar.getBoundingClientRect().top + 0.5) out.push(`behind the tab bar: ${name(last)}`);
    scrollTo({ top: 0, behavior: "instant" });
  }
  // Primary actions: 44 px to touch.
  // Primary actions on a touch screen (the phone and tablet layout): 44 px.
  if (W <= 860) for (const e of view.querySelectorAll(".btn, button, .golink")) if (shown(e) && !e.closest("details") && e.getBoundingClientRect().height < 43.5) out.push(`too small to touch: ${name(e)}`);
  return out;
});

// WCAG AA: every bit of text against the background it sits on (4.5:1; 3:1 for large text).
const contrast = (p) => p.evaluate(() => {
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const bg = (e) => { for (let a = e; a; a = a.parentElement) { const c = rgb(getComputedStyle(a).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.5) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
  const out = [], view = document.querySelector("[data-view]:not([hidden])");
  for (const e of view.querySelectorAll("*")) {
    if (e.closest("svg") || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    const r = e.getBoundingClientRect(); if (!r.width) continue;
    const s = getComputedStyle(e), fg = rgb(s.color), b = bg(e);
    const [hi, lo] = [lum(fg), lum(b)].sort((x, y) => y - x), ratio = (hi + 0.05) / (lo + 0.05);
    const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && Number(s.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) out.push(`${ratio.toFixed(2)}: "${e.textContent.trim().slice(0, 30)}"`);
  }
  return out;
});

for (const name of fits) test(`${name} (${STATES[name]}): Overview and Analytics fit every width from 320 to 1440 px`, T, async () => {
  const p = await signedIn(name);
  for (const route of name === "no-work" ? ["overview"] : ["overview", "overview/analytics"]) {
    await ready(p, route);
    for (const width of WIDTHS) {
      await p.setViewportSize({ width, height: 800 });
      await frame(p);
      assert.deepEqual(await problems(p), [], `${route} at ${width}px`);
    }
    // Each chart's table, opened: the page never scrolls sideways at 320 px (a table may scroll in
    // its own box there), and from 360 px the tables fit (CI's fonts are wider than this computer's).
    await p.evaluate(() => { for (const d of document.querySelectorAll("[data-view]:not([hidden]) details.tv")) d.open = true; });
    for (const width of [320, 360]) {
      await p.setViewportSize({ width, height: 800 });
      await frame(p);
      assert.deepEqual(await problems(p), [], `${route}, tables open, at ${width}px`);
    }
    assert.deepEqual(await p.$$eval("[data-view]:not([hidden]) details.tv .scroll", (ss) => ss.filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent.slice(0, 40))), [], "tables fit at 360 px");
  }
  assert.deepEqual(p.errors, []);
  await p.close();
});

if (part !== "rest") return;
test("the Overview answers in order: unbilled, hours, ready to bill, activity, documents, analytics; no metric twice", T, async () => {
  const p = await signedIn("multi-client");
  await ready(p, "overview");
  const order = await p.$$eval("#o-body > *", (es) => es.map((e) => e.id || e.getAttribute("aria-labelledby") || e.className));
  assert.deepEqual(order, ["o-unbilled-h", "o-ready-h", "o-activity", "o-docs-h", "golink"]);
  const big = await p.$$eval("#o-body .big", (es) => es.map((e) => parseFloat(getComputedStyle(e).fontSize)));
  const rest = await p.$$eval("#o-body h2, #o-body dd, #o-body .rb-num b", (es) => Math.max(...es.map((e) => parseFloat(getComputedStyle(e).fontSize))));
  assert.ok(Math.min(...big) > rest, "the unbilled amount is the largest thing on the page");
  const hero = await p.textContent(".hero");
  assert.match(hero, /Recorded/); assert.match(hero, /Added by hand/); assert.match(hero, /Billable/);
  assert.doesNotMatch(hero, /CAD.*CAD/s, "the currency once");
  // Clients without a rate: hours, never a made-up amount; Create documents, not an invoice.
  const cedar = p.locator("#ready li", { hasText: "Cedar Bookkeeping" });
  assert.match(await cedar.textContent(), /No rate/);
  assert.equal(await cedar.getByRole("link", { name: "Create Cedar Bookkeeping's documents" }).count(), 1);
  // Invoiced: said so, nothing more to create.
  const fern = p.locator("#ready li", { hasText: "Fernhill Dental" });
  assert.match(await fern.textContent(), /Invoiced/);
  assert.equal(await fern.getByRole("link", { name: /Create/ }).count(), 0);
  assert.match(await p.textContent("#o-idle"), /Northwind Studio/, "clients with no work, in one line");
  // A session nobody assigned: said, with the way to the Work log where it's asked.
  assert.equal(await p.textContent("#o-assign"), "1 session to assign");
  await p.click("#o-assign");
  await p.waitForFunction(() => location.hash === "#work" && !document.querySelector("#w-ask").hidden);
  await p.close();
});

test("the billing period: the last cycle's unbilled work, kept for this tab", T, async () => {
  const p = await signedIn("multi-client", { width: 390 });
  await ready(p, "overview");
  const now = await p.textContent("#o-amounts");
  await p.click("[data-period=previous]");
  await p.waitForFunction(() => document.querySelector("[data-period=previous]").getAttribute("aria-pressed") === "true" && document.querySelector("#o-sub").textContent.startsWith("Last"));
  await p.waitForFunction((n) => document.querySelector("#o-amounts").textContent !== n, now);
  assert.match(await p.textContent("#ready"), /Alderbrook Market[\s\S]*ended/);
  assert.equal(await p.isVisible("#o-facts dt:text('Today')"), false, "no Today in a cycle that's over");
  await p.reload(); await ready(p, "overview");
  assert.equal(await p.getAttribute("[data-period=previous]", "aria-pressed"), "true");
  await p.click("[data-period=current]");
  await p.waitForFunction(() => document.querySelector("#o-sub").textContent.startsWith("Current"));
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("work added by hand is never recorded time; no projection or ratio from it", T, async () => {
  const p = await signedIn("manual-only", { width: 390 });
  await ready(p, "overview");
  const facts = await p.$$eval("#o-facts > div", (ds) => Object.fromEntries(ds.map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent])));
  assert.deepEqual([facts.Billable, facts.Recorded, facts["Added by hand"]], ["9.50 h", "0h 00m", "9.50 h"]);
  assert.match(await p.textContent(".legend") ?? "", /Added by hand/);
  await ready(p, "overview/analytics");
  const card = await p.textContent("#n-cycle article");
  assert.match(card, /By the end—from 5 days worked/, "two days worked: no projection");
  assert.doesNotMatch(await p.textContent("#analysis"), /%|per recorded hour/);
  await p.close();
});

test("loading, then a failed request: a way to try again that works", T, async () => {
  const p = await signedIn("mixed", { width: 360 });
  let fail = true, release;
  const held = new Promise((r) => (release = r));
  await p.route("**/v1/earnings*", async (r) => { await held; return fail ? r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The service is busy. Try again in a minute." }) }) : r.continue(); });
  await p.goto(p.url0 + "/app#overview");
  await p.waitForSelector("#o-loading:not([hidden])");
  assert.equal(await p.getAttribute("#overview-main", "aria-busy"), "true");
  assert.deepEqual(await problems(p), []);
  release();
  await p.waitForSelector("#o-failed:not([hidden])");
  assert.match(await p.textContent("#o-err"), /busy/);
  assert.equal(await p.isVisible("#o-body"), false, "no stale or empty numbers under an error");
  fail = false;
  await p.click("#o-retry");
  await p.waitForSelector("#o-body:not([hidden]) #ready li");
  // Analytics too.
  await p.route("**/v1/analytics*", (r) => r.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
  await p.goto(p.url0 + "/app#overview/analytics");
  await p.waitForSelector("#n-failed:not([hidden])");
  await p.unroute("**/v1/analytics*");
  await p.click("#n-retry");
  await p.waitForSelector("#n-failed", { state: "hidden" });
  await p.waitForSelector("#n-cycle article");
  await p.close();
});

for (const colorScheme of ["light", "dark"]) test(`${colorScheme}: every word on the Overview and Analytics has AA contrast`, T, async () => {
  for (const name of ["multi-client", "hidden"]) {
    const p = await signedIn(name, { colorScheme });
    for (const route of ["overview", "overview/analytics"]) {
      await ready(p, route);
      for (const width of [390, 1440]) { await p.setViewportSize({ width, height: 800 }); await frame(p); assert.deepEqual(await contrast(p), [], `${name} ${route} ${width}`); }
    }
    await p.close();
  }
});

for (const locale of ["fr-CA", "de-DE", "en-IN", "ja-JP"]) test(`a ${locale} browser: one English format throughout, nothing breaks`, T, async () => {
  const p = await signedIn("multi-currency", { locale, width: 390 });
  for (const route of ["overview", "overview/analytics"]) {
    await ready(p, route);
    const text = await p.evaluate(() => document.querySelector("[data-view]:not([hidden])").innerText);
    assert.doesNotMatch(text, /\d,\d\d\s?(\$|€)|\d\.\d{3},\d\d| |déc\.|Dez\.|\d+月/, "no French, German or Japanese formats");
    assert.match(text, /\$\d|€\d|¥\d/, "symbols before amounts, as in English");
    for (const width of [320, 1440]) { await p.setViewportSize({ width, height: 800 }); await frame(p); assert.deepEqual(await problems(p), [], `${route} ${width}`); }
  }
  assert.deepEqual(p.errors, []);
  await p.close();
});
}
