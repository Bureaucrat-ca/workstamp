// The Overview and its Analytics (Earnings, Time and Clients), in a real browser, in every state an
// account can be in (tests/blackbox/states.mjs) and at every width from 320 px: nothing sticks out
// of the screen or out of its box, money never overflows, the page never scrolls sideways nor
// inside a box, the last thing on a phone isn't hidden behind the tab bar, primary actions are
// 44 px, nothing reads NaN, Infinity or a percentage of recorded time, money is always symbol,
// amount and code and time always decimal hours, text keeps WCAG AA contrast in light and dark,
// and the browser's language (fr-CA, de-DE, en-IN, ja-JP) never leaks a foreign number format into
// the English page. One page per state, resized through the widths; measurements in the page.
// Pixel comparisons are in tests/visual/ (local only: rasterising differs between machines).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, idle, page as newPage, startServer, testFontGaps } from "./harness.mjs";
import { PER_SERVER, STATES, seedState } from "./states.mjs";

//
// The tests are split over six files that node runs side by side (overview-*.test.mjs, each
// seeding only the accounts it uses), so CI's black-box job stays short: run(part) defines one.
const WIDTHS = [320, 360, 390, 430, 768, 1024, 1440];
const NAMES = Object.keys(STATES);
const PARTS = {
  "fit-a": { fits: NAMES.slice(0, 3), states: NAMES.slice(0, 3) },
  "fit-b": { fits: NAMES.slice(3, 6), states: NAMES.slice(3, 6) },
  "fit-c": { fits: NAMES.slice(6, 9), states: NAMES.slice(6, 9) },
  "fit-d": { fits: NAMES.slice(9), states: NAMES.slice(9) },
  "rest-a": { fits: [], states: ["multi-client", "hidden"] },
  "rest-b": { fits: [], states: ["manual-only", "mixed", "multi-currency"] },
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
const VIEWS = ["overview/analytics", "overview/analytics/time", "overview/analytics/clients"];
const ready = async (p, route, load = true) => {
  if (load) await p.goto(`${p.url0}/app#${route}`);
  await p.waitForFunction((r) => !document.querySelector(`[data-view=${r}]`)?.hidden && document.querySelector("#overview-main")?.getAttribute("aria-busy") !== "true" && document.querySelector("#analysis")?.getAttribute("aria-busy") !== "true", route === "overview" ? "overview" : "analytics");
  if (route !== "overview") await p.waitForFunction((v) => !document.querySelector("#n-body").hidden && document.querySelector("#n-body").dataset.nview === v, route.split("/")[2] || "earnings");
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
  // One scroll: the page's. Nothing scrolls up and down inside a box.
  for (const e of view.querySelectorAll("*")) { const o = getComputedStyle(e).overflowY; if ((o === "auto" || o === "scroll") && e.scrollHeight > e.clientHeight + 1) out.push(`scrolls inside: ${name(e)}`); }
  for (const e of view.querySelectorAll("*")) {
    if (!shown(e) || e.closest("svg") && e.tagName !== "svg") continue;
    const r = e.getBoundingClientRect();
    if (r.left < -0.5 || r.right > W + 0.5) out.push(`off the screen: ${name(e)}`);
    // Text (money above all) wider than its own box.
    if (e.children.length === 0 && e.textContent.trim() && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== "visible") out.push(`text overflows: ${name(e)}`);
    // Text squeezed into a sliver: a name broken every few letters, ten lines and more.
    if (e.children.length === 0 && e.textContent.trim().length > 20 && r.height > 10 * (parseFloat(getComputedStyle(e).lineHeight) || 20)) out.push(`squeezed: ${name(e)}`);
    for (let a = e.parentElement; a && a !== view; a = a.parentElement) {
      if (getComputedStyle(a).overflowX === "visible") continue;
      const b = a.getBoundingClientRect();
      if (r.left < b.left - 0.5 || r.right > b.right + 0.5) { out.push(`clipped: ${name(e)} in ${name(a)}`); break; }
    }
  }
  // Money and hours inside their row or card.
  for (const e of view.querySelectorAll(".big, .rb-num b, .breakdown dd, .stats dd, .doc-end .num")) {
    if (!shown(e)) continue;
    const r = e.getBoundingClientRect(), box = e.closest(".hero-main, .hero-hours, .hero-foot, .rb, .ccard, .stats, .docrows li").getBoundingClientRect();
    if (r.right > box.right + 0.5 || r.left < box.left - 0.5) out.push(`money out of its box: ${name(e)}`);
  }
  // A figure on one line: no amount or number broken in the middle ("$298,000,000.0" / "0").
  for (const e of view.querySelectorAll(".big, .rb-num b, .breakdown dd, .stats dd, .doc-end .num, td.n")) {
    if (!shown(e)) continue;
    // The text's lines only: a link's box around the figure (44 px to touch) isn't a line.
    const lines = new Set(), walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let t; (t = walk.nextNode());) { const range = document.createRange(); range.selectNodeContents(t); for (const q of range.getClientRects()) if (q.width > 0) lines.add(Math.round(q.top)); }
    if (lines.size > 1 && !/\s/.test(e.textContent.trim())) out.push(`figure broken over lines: ${name(e)}`);
  }
  // Charts inside their box, every label too.
  for (const svg of view.querySelectorAll("svg.chart")) {
    const b = svg.parentElement.getBoundingClientRect();
    for (const t of svg.querySelectorAll("text")) { const r = t.getBoundingClientRect(); if (r.width && (r.left < b.left - 1 || r.right > b.right + 1)) out.push(`chart label outside: "${t.textContent}"`); }
  }
  const text = view.innerText;
  // A client's share of the earnings (the pie's legend and table) is the one percentage allowed: of money, never of time.
  const plain = [...view.querySelectorAll("[data-share] li, [data-share] table")].reduce((t, e) => t.replace(e.innerText, ""), text);
  for (const bad of [/NaN/, /Infinity/, /undefined/, /null\b/]) if (bad.test(text)) out.push(`reads ${bad}`);
  for (const bad of [/\d\s?%/, /per recorded hour/i]) if (bad.test(plain)) out.push(`reads ${bad}`);
  // One format per kind (site/ws/format.js), outside the charts' axes: money is symbol, amount and
  // code; time is decimal hours, never "1h 08m".
  // (A large figure sets its code in its own span: read as one.)
  const words = [...view.querySelectorAll("*")].filter((e) => shown(e) && !e.closest("svg") && !e.parentElement.closest(".hero-amt")).flatMap((e) => (e.matches(".hero-amt") ? [e.innerText.replace(/\s+/g, " ")] : [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data))).join("\n");
  for (const m of words.matchAll(/[$€¥£][\d,]+(?:\.\d+)?(?![\d.,])(?! [A-Z]{3})/g)) out.push(`money without its code: "${m[0]}"`);
  for (const m of words.matchAll(/\d+h \d\dm/g)) out.push(`time not in decimal hours: "${m[0]}"`);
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
  if (W <= 860) for (const e of view.querySelectorAll(".btn, button, .golink, .rb-link, .docrows a, .shead a")) if (shown(e) && !e.closest("details") && e.getBoundingClientRect().height < 43.5) out.push(`too small to touch: ${name(e)}`);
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

// To another of the app's screens without loading the page again (the app's own hash links).
const go = async (p, route) => {
  await p.evaluate((r) => { location.hash = r; }, route);
  await p.waitForFunction((r) => location.hash === "#" + r, route);
  await ready(p, route, false);
};

for (const name of fits) test(`${name} (${STATES[name]}): the Overview and Analytics' three views fit every width from 320 to 1440 px`, T, async () => {
  const p = await signedIn(name);
  await ready(p, "overview");
  for (const route of ["overview", ...VIEWS]) {
    await go(p, route);
    for (const width of WIDTHS) {
      await p.setViewportSize({ width, height: 800 });
      await frame(p);
      assert.deepEqual(await problems(p), [], `${route} at ${width}px`);
    }
    // Each chart's table, opened: the page never scrolls sideways at 320 px (a table may scroll in
    // its own box there), and from 360 px the tables fit (CI's fonts are wider than this computer's).
    if (!await p.evaluate(() => { const ds = document.querySelectorAll("[data-view]:not([hidden]) details.tv"); ds.forEach((d) => { d.open = true; }); return ds.length; })) continue;
    for (const width of [320, 360]) {
      await p.setViewportSize({ width, height: 800 });
      await frame(p);
      assert.deepEqual(await problems(p), [], `${route}, tables open, at ${width}px`);
    }
    assert.deepEqual(await p.$$eval("[data-view]:not([hidden]) details.tv .scroll", (ss) => ss.filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent.slice(0, 40))), [], "tables fit at 360 px");
  }
  if (name === "no-work") {
    // An empty account: the way to start, wherever it looks.
    await go(p, "overview");
    assert.deepEqual(await p.$$eval("#o-start a", (as) => as.map((a) => a.textContent)), ["Install the plugin", "Add work by hand", "Add a client"]);
    for (const v of ["overview/analytics", "overview/analytics/clients"]) { await go(p, v); assert.equal(await p.textContent("#n-body .empty a"), "Add a client"); }
  }
  assert.deepEqual(p.errors, []);
  await p.close();
});

if (part === "rest-a") {
test("the Overview answers in order: the summary, what to do, then the week, clients, recent work and billing, then the recording", T, async () => {
  const p = await signedIn("multi-client");
  await ready(p, "overview");
  const order = await p.$$eval("#o-body > *", (es) => es.map((e) => e.id || e.getAttribute("aria-labelledby") || e.className));
  assert.deepEqual(order, ["o-unbilled-h", "o-todo", "ov-grid", "o-status"]);
  assert.deepEqual(await p.$$eval(".ov-grid > *", (es) => es.map((e) => e.id || e.className)), ["o-week", "o-clients", "o-recent", "ov-billing"]);
  // Unbilled leads, the largest thing on the page, with its own hours under it; the cycle's
  // totals (billable hours, invoiced per currency) apart from it; recorded and by hand under them.
  const big = await p.$$eval("#o-body .big", (es) => es.map((e) => parseFloat(getComputedStyle(e).fontSize)));
  const rest = await p.$$eval("#o-body h2, #o-body dd, #o-body .rb-num b", (es) => Math.max(...es.map((e) => parseFloat(getComputedStyle(e).fontSize))));
  assert.equal(big.length, 1);
  assert.ok(big[0] > rest * 1.5, "unbilled is the largest thing on the page");
  assert.equal(await p.textContent("#o-unbilled-hours"), "5.50 h unbilled");
  const cycle = await p.$$eval("#o-totals > div", (ds) => ds.map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent]));
  assert.deepEqual(cycle, [["Billable", "6.75 h"], ["Invoiced", "$137.50 CAD"]]);
  assert.equal(await p.textContent("#o-billable"), "6.75 h");
  assert.deepEqual(await p.$$eval("#o-facts dt", (ds) => ds.map((d) => d.textContent)), ["Recorded", "Added by hand", "Days worked", "Today"]);
  assert.doesNotMatch(await p.textContent(".hero-main"), /CAD.*CAD/s, "the currency once");
  // Analytics from the clients' heading; recent documents open the document.
  assert.equal(await p.getAttribute("#o-clients .shead a", "href"), "#overview/analytics/clients");
  const doc = p.locator("#o-docs li a").first();
  assert.match(await doc.textContent(), /Invoice 2026-0001[\s\S]*Fernhill Dental[\s\S]*\$137\.50 CAD/);
  await doc.click();
  await p.waitForFunction(() => location.hash.startsWith("#documents/") && document.querySelector("#d-rows tr.hl"));
  await go(p, "overview");
  // Ready to bill apart from invoiced.
  assert.deepEqual(await p.$$eval("#ready > li .rb-who b", (bs) => bs.map((b) => b.textContent)), ["Alderbrook Market", "Cedar Bookkeeping"]);
  assert.deepEqual(await p.$$eval("#invoiced > li .rb-who b", (bs) => bs.map((b) => b.textContent)), ["Fernhill Dental"]);
  const fern = p.locator("#invoiced li", { hasText: "Fernhill Dental" });
  assert.match(await fern.textContent(), /\$137\.50 CAD/);
  assert.equal(await fern.getByRole("link", { name: /Create/ }).count(), 0, "nothing more to create");
  assert.equal(await fern.getByRole("link", { name: "Review Fernhill Dental's work" }).count(), 1, "the whole row reviews the work");
  assert.match(await p.textContent("#o-idle"), /Northwind Studio/, "clients with no work, in one line");
  // No rate: hours, never a made-up amount; Create documents, not an invoice; Set rate goes to the rate.
  const cedar = p.locator("#ready li", { hasText: "Cedar Bookkeeping" });
  assert.equal(await cedar.getByRole("link", { name: "Create Cedar Bookkeeping's documents" }).count(), 1);
  await cedar.getByRole("link", { name: "Set Cedar Bookkeeping's rate" }).click();
  await p.waitForFunction(() => document.activeElement?.id === "cl-rate" && document.querySelector("#cl-name").textContent === "Cedar Bookkeeping");
  // A session nobody assigned: said, with the action that leads to it, its client list focused.
  await go(p, "overview");
  assert.equal(await p.textContent("#o-todo li span"), "1 session to assign");
  await p.click("#o-assign");
  await p.waitForFunction(() => location.hash === "#work/assign" && !document.querySelector("#w-ask").hidden && document.activeElement?.closest("#w-ask"));
  assert.deepEqual(p.errors, []);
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
  await p.reload(); await ready(p, "overview", false);
  assert.equal(await p.getAttribute("[data-period=previous]", "aria-pressed"), "true");
  await p.click("[data-period=current]");
  await p.waitForFunction(() => document.querySelector("#o-sub").textContent.startsWith("Current"));
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("phones: the tab bar stays at the bottom with the safe area under it, and the page's end clears it", T, async () => {
  const p = await signedIn("multi-client", { width: 390, height: 700 });
  await ready(p, "overview");
  const css = await p.evaluate(() => [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).flatMap((r) => (r.cssRules ? [...r.cssRules] : [r])).map((r) => r.cssText).join("\n"));
  assert.match(css, /\.tabbar \{[^}]*position: fixed;[^}]*bottom: 0px;[^}]*padding: 4px 4px calc\(4px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /\.content \{[^}]*padding: 20px 16px calc\(92px \+ env\(safe-area-inset-bottom\)\)/);
  for (const route of ["overview", ...VIEWS]) {
    await go(p, route);
    const m = await p.evaluate(() => {
      scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      const bar = document.querySelector(".tabbar").getBoundingClientRect(), view = document.querySelector("[data-view]:not([hidden])").getBoundingClientRect();
      const out = { barBottom: Math.round(bar.bottom), h: innerHeight, gap: Math.round(bar.top - view.bottom), sideways: document.documentElement.scrollWidth - innerWidth };
      scrollTo({ top: 0, behavior: "instant" });
      return out;
    });
    assert.equal(m.barBottom, m.h, `${route}: the bar sits on the bottom edge`);
    assert.ok(m.gap >= 16, `${route}: the last thing ends ${m.gap}px above the bar`);
    assert.equal(m.sideways, 0);
  }
  await p.close();
});

// Each client keeps its own colour on Earnings (never one by rank): its slice and its bar match.
// Before each currency's earnings, a pie of each client's share in that currency only.
test("Earnings: a pie per currency of each client's share, each client its own colour, the same in every chart", T, async () => {
  const p = await signedIn("multi-client", { width: 390 });
  await ready(p, "overview");
  await go(p, "overview/analytics");
  await p.waitForSelector("#n-body figure[data-share] svg.chart path[data-client]");
  const pies = await p.$$eval("#n-body figure[data-share]", (fs) => fs.map((f) => ({
    caption: f.querySelector("figcaption").textContent, label: f.querySelector("svg").getAttribute("aria-label"),
    slices: Object.fromEntries([...f.querySelectorAll("svg path[data-client]")].map((s) => [s.dataset.client, getComputedStyle(s).fill])),
    legend: [...f.querySelectorAll("[data-share] li, li[data-share]")].map((li) => li.textContent),
    table: !!f.querySelector("details table"),
  })));
  assert.equal(pies.length, 1, "one currency with two clients earning: one pie");
  const [pie] = pies;
  assert.match(pie.caption, /CAD/);
  assert.match(pie.label, /CAD/);
  assert.deepEqual(Object.keys(pie.slices).sort(), ["Alderbrook Market", "Fernhill Dental"], "only that currency's clients");
  assert.notEqual(pie.slices["Alderbrook Market"], pie.slices["Fernhill Dental"], "two clients, two colours");
  assert.equal(pie.legend.length, 2);
  for (const t of pie.legend) assert.match(t, /^(Alderbrook Market|Fernhill Dental).*\$[\d,.]+ CAD.*\d+ ?%/);
  const shares = pie.legend.map((t) => Number(/(\d+) ?%/.exec(t)[1]));
  assert.ok(Math.abs(shares[0] + shares[1] - 100) <= 1, `shares add up: ${shares}`);
  assert.ok(pie.table, "the pie can be read as a table");
  // The pie comes before the earnings it splits.
  const order = await p.$$eval("#n-body .figs > figure", (fs) => fs.map((f) => (f.hasAttribute("data-share") ? "share" : f.querySelector("figcaption").textContent)));
  assert.deepEqual(order.slice(0, 2), ["share", "Earnings · CAD"]);
  // The same client, the same colour, in the bars by client.
  const bars = await p.$$eval("#n-body svg.chart path.bar[data-client]", (ps) => Object.fromEntries(ps.map((b) => [b.dataset.client, getComputedStyle(b).fill])));
  assert.deepEqual(bars, pie.slices);
  // Each month's earnings are split by client, in the same colours, each part sized by its amount;
  // the table has a column per client and the total.
  const earn = await p.$$eval("#n-body .figs > figure", (fs) => {
    const f = fs.find((x) => x.querySelector("figcaption")?.textContent === "Earnings · CAD");
    const svg = f.querySelector("svg.chart");
    return {
      months: [...svg.querySelectorAll(":scope > g")].map((g) => [...g.querySelectorAll("path[data-client]")].map((s) => ({ client: s.dataset.client, fill: getComputedStyle(s).fill, h: s.getBBox().height }))),
      head: [...f.querySelectorAll("details thead th")].map((t) => t.textContent),
      rows: [...f.querySelectorAll("details tbody tr")].map((r) => [...r.cells].map((c) => c.textContent)),
    };
  });
  assert.deepEqual(earn.head, ["Month", "Client", "Earned"]);
  const num = (t) => Number(String(t).replace(/[^\d.]/g, "")) || 0;
  // The table: a row per client a month earned from, then that month's total.
  const monthsOf = [...new Set(earn.rows.map((r) => r[0]))];
  const both = monthsOf.findIndex((m) => ["Alderbrook Market", "Fernhill Dental"].every((c) => earn.rows.some((r) => r[0] === m && r[1] === c && num(r[2]) > 0)));
  assert.ok(both >= 0, "a month where both clients earned");
  const amt = Object.fromEntries(earn.rows.filter((r) => r[0] === monthsOf[both]).map((r) => [r[1], num(r[2])]));
  assert.equal(amt.Total, Math.round((amt["Alderbrook Market"] + amt["Fernhill Dental"]) * 100) / 100, "the month's total");
  const parts = earn.months[both];
  assert.equal(parts.length, 2, "that month's bar has a part per client");
  for (const s of parts) assert.equal(s.fill, pie.slices[s.client], `${s.client}: its own colour`);
  const all = parts.reduce((a, s) => a + s.h, 0) + 2;
  for (const s of parts) assert.ok(Math.abs(s.h - (all * amt[s.client]) / (amt["Alderbrook Market"] + amt["Fernhill Dental"])) <= 3, `${s.client}: sized by its amount`);
  // Hidden amounts: no shares either.
  const h = await signedIn("hidden", { width: 390 });
  await ready(h, "overview");
  await go(h, "overview/analytics");
  assert.equal(await h.locator("#n-body figure[data-share]").count(), 0);
  assert.deepEqual(p.errors, []);
  await h.close(); await p.close();
});

for (const colorScheme of ["light", "dark"]) test(`${colorScheme}: every word on the Overview and Analytics' three views has AA contrast`, T, async () => {
  for (const name of ["multi-client", "hidden"]) {
    const p = await signedIn(name, { colorScheme });
    await ready(p, "overview");
    for (const route of ["overview", ...VIEWS]) {
      await go(p, route);
      for (const width of [390, 1440]) { await p.setViewportSize({ width, height: 800 }); await frame(p); assert.deepEqual(await contrast(p), [], `${name} ${route} ${width}`); }
    }
    await p.close();
  }
});

}
if (part === "rest-b") {
test("work added by hand is never recorded time; no projection or ratio from it", T, async () => {
  const p = await signedIn("manual-only", { width: 390 });
  await ready(p, "overview");
  const facts = await p.$$eval("#o-facts > div", (ds) => Object.fromEntries(ds.map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent])));
  assert.deepEqual([await p.textContent("#o-billable"), facts.Recorded, facts["Added by hand"]], ["9.50 h", "0.00 h", "9.50 h"]);
  assert.match(await p.textContent("#o-cl-rows"), /0\.00 h9\.50 h billable · 9\.50 h by hand/, "by client: none recorded, all by hand");
  await go(p, "overview/analytics/clients");
  const card = await p.textContent("#n-cycle article");
  assert.doesNotMatch(card, /By the end/, "two days worked: no projection");
  await go(p, "overview/analytics/time");
  assert.match(await p.textContent("#n-body .stats"), /Billable9\.50 hRecorded0\.00 hAdded by hand9\.50 h/);
  assert.doesNotMatch(await p.textContent("#analysis"), /%|per recorded hour/);
  await p.close();
});

test("loading, then a failed request: a way to try again that works, on the Overview and in Analytics", T, async () => {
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
  // Analytics: loading, then failed, then again.
  let releaseA;
  const heldA = new Promise((r) => (releaseA = r));
  await p.route("**/v1/analytics*", async (r) => { await heldA; return r.fulfill({ status: 500, contentType: "application/json", body: "{}" }); });
  await p.goto(p.url0 + "/app#overview/analytics/time");
  await p.waitForSelector("#n-loading:not([hidden])");
  assert.equal(await p.getAttribute("#analysis", "aria-busy"), "true");
  assert.deepEqual(await problems(p), []);
  releaseA();
  await p.waitForSelector("#n-failed:not([hidden])");
  assert.equal(await p.isVisible("#n-body"), false);
  await p.unroute("**/v1/analytics*");
  await p.click("#n-retry");
  await p.waitForSelector("#n-failed", { state: "hidden" });
  await p.waitForSelector("#n-body[data-nview=time] svg.chart");
  assert.deepEqual(p.errors.filter((e) => !/^Failed to load resource/.test(e)), [], "only the failures made here");
  await p.close();
});

for (const locale of ["fr-CA", "de-DE", "en-IN", "ja-JP"]) test(`a ${locale} browser: one English format throughout, nothing breaks`, T, async () => {
  const p = await signedIn("multi-currency", { locale, width: 390 });
  await ready(p, "overview");
  for (const route of ["overview", ...VIEWS]) {
    await go(p, route);
    const text = await p.evaluate(() => document.querySelector("[data-view]:not([hidden])").innerText);
    assert.doesNotMatch(text, /\d,\d\d\s?(\$|€)|\d\.\d{3},\d\d|\u202f|déc\.|Dez\.|\d+月/, "no French, German or Japanese formats");
    if (route !== "overview/analytics/time") assert.match(text, /\$\d|€\d|¥\d/, "symbols before amounts, as in English");
    for (const width of [320, 1440]) { await p.setViewportSize({ width, height: 800 }); await frame(p); assert.deepEqual(await problems(p), [], `${route} ${width}`); }
  }
  if (locale === "fr-CA") {
    // Each currency in the one format, wherever it shows.
    await go(p, "overview");
    const amounts = await p.$$eval("#ready .rb-num b", (bs) => bs.map((b) => b.textContent));
    for (const a of ["$240.00 CAD", "€90.00 EUR", "¥30,000 JPY"]) assert.ok(amounts.includes(a), `${a} in ${amounts}`);
    for (const a of amounts) assert.match(a, /^[$€¥][\d,]+(\.\d\d)? (CAD|USD|EUR|JPY)$/);
  }
  assert.deepEqual(p.errors, []);
  await p.close();
});
}
}
