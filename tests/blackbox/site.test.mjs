// The site in a real browser, served with the API by the local server.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, page, startServer } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const PAGES = ["/", "/app", "/docs", "/docs/install", "/docs/mcp-api", "/account", "/privacy", "/terms", "/contact"];

for (const width of [1280, 390]) test(`every page loads clean at ${width}px, and every internal link resolves`, async () => {
  const p = await page({ width });
  const links = new Set();
  for (const path of PAGES) {
    const res = await p.goto(server.url + path);
    assert.equal(res.status(), 200, path);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${path} overflows`);
    for (const h of await p.$$eval("a[href^='/']", (as) => as.map((a) => a.getAttribute("href")))) links.add(h.split("#")[0] || "/");
  }
  for (const l of links) assert.equal((await fetch(server.url + l)).status, 200, l);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("a visitor signs in on the site, starts Professional, and manages the plan", async () => {
  const p = await page({ width: 390 });
  await p.goto(server.url + "/account");
  await p.fill("#email", "web@example.com");
  await p.getByRole("button", { name: "Send code" }).click();
  await p.waitForSelector("#code:visible");
  const { code } = await (await server.fake("/fake/mail?to=web@example.com")).json();
  await p.fill("#code", "000000");
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForSelector("#err:has-text('isn')");
  await p.fill("#code", code);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForURL(/\/app$/);
  await p.click("[data-view=home] [data-plan=pro]");
  await p.waitForURL(/\/app#settings\/account$/);
  await p.waitForSelector("#plan-title:has-text('Professional')");
  assert.match(await p.textContent("#plan-text"), /Active until/);
  assert.doesNotMatch(await p.textContent("main"), /trial|free until|days free/i);
  await p.click("#manage");
  await p.waitForSelector("[data-view=home]:not([hidden])");
  await p.goto(server.url + "/app#settings/account");
  await p.click("#out");
  await p.waitForSelector("#email:visible");
  // The one wrong code above is answered 400; the browser logs that, nothing else may fail.
  assert.deepEqual(p.errors, ["Failed to load resource: the server responded with a status of 400 (Bad Request)"]);
  await p.close();
});

test("the homepage offers the plugin and sign-in before how it works, and the sample files; no installer", async () => {
  const p = await page({ width: 390 });
  await p.goto(server.url + "/");
  const top = (sel) => p.$eval(sel, (e) => e.getBoundingClientRect().top + scrollY);
  assert.ok(await top("#install") < await top("#demo"), "install comes first on a phone");
  assert.match(await p.textContent("#install"), /\/plugin install workstub@workstub/);
  assert.match(await p.textContent("#install"), /Sign Workstub in/);
  assert.doesNotMatch(await p.textContent("body"), /curl|install\.sh|trial/i);
  assert.equal((await fetch(server.url + "/install.sh")).status, 404, "no install script");
  for (const f of ["timesheet.xlsx", "invoice.pdf"]) {
    assert.ok(await p.$(`a[href='/samples/${f}'][download]`), f);
    const res = await fetch(server.url + "/samples/" + f);
    assert.equal(res.status, 200, f);
    assert.ok((await res.arrayBuffer()).byteLength > 1000, f);
  }
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("one price: every page that names the price says what the pricing section says", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const dir = new URL("../../site/", import.meta.url);
  const home = readFileSync(new URL("index.html", dir), "utf8");
  const [, amount, currency] = /data-price="(\d+)" data-currency="([A-Z]{3})">US\$\1</.exec(home);
  assert.equal(currency, "USD");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".html"))) {
    const html = readFileSync(new URL(f, dir), "utf8");
    for (const [m] of html.matchAll(/US\$[\d.]+/g)) assert.equal(m, `US$${amount}`, f);
    for (const [, a] of html.matchAll(/data-price="(\d+)"/g)) assert.equal(a, amount, f);
  }
});

test("the install tabs work with the keyboard, and a phone reaches GitHub, pricing and the install from the menu", async () => {
  const p = await page({ width: 390 });
  await p.goto(server.url + "/");
  const tab = (name) => p.getByRole("tab", { name });
  await tab("Claude Code").focus();
  await p.keyboard.press("ArrowRight");
  assert.equal(await tab("Codex").getAttribute("aria-selected"), "true");
  assert.ok(await p.isVisible("#in-codex") && !(await p.isVisible("#in-claude")));
  assert.match(await p.textContent("#in-codex"), /codex plugin add workstub@workstub/);
  await p.keyboard.press("Home");
  assert.equal(await tab("Claude Code").getAttribute("aria-selected"), "true");
  await p.getByLabel("More links").click();
  for (const name of ["GitHub", "Pricing", "Install free"]) assert.ok(await p.locator(".more-menu").getByRole("link", { name }).isVisible(), name);
  await p.keyboard.press("Escape");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("verify says what it found: no proof in a free sample, and nothing for other files", async () => {
  const p = await page({ width: 390 });
  await p.goto(server.url + "/verify");
  const sample = Buffer.from(await (await fetch(server.url + "/samples/invoice.pdf")).arrayBuffer());
  await p.setInputFiles("#file", { name: "invoice.pdf", mimeType: "application/pdf", buffer: sample });
  await p.waitForSelector(".verdict:has-text('no Workstub proof')");
  assert.deepEqual(await p.locator("#checks li").evaluateAll((li) => li.map((x) => `${x.className}: ${x.querySelector("b").textContent}`)), ["incomplete: Workstub signature"], "nothing to check: incomplete, not passed");
  // One line on what integrity doesn't show; no explanatory list.
  assert.match(await p.textContent("#limits"), /^Integrity only: not the work's quality or the billing's accuracy\./);
  assert.equal(await p.locator("main ul:not(#checks), main h2").count(), 0);
  await p.setInputFiles("#file", { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await p.waitForSelector(".verdict:has-text('not a PDF or XLSX')");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("every page runs under the site's Content-Security-Policy (site/vercel.json) without a violation", async () => {
  const p = await page();
  await p.addInitScript(() => { window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  for (const path of [...PAGES, "/verify"]) {
    const res = await p.goto(server.url + path);
    const h = res.headers();
    assert.match(h["content-security-policy"] || "", /script-src 'self'/, path);
    assert.match(h["content-security-policy"], /frame-ancestors 'none'/);
    assert.equal(h["x-content-type-options"], "nosniff");
    assert.equal(h["referrer-policy"], "strict-origin-when-cross-origin");
    await p.waitForLoadState("networkidle");
    assert.deepEqual(await p.evaluate(() => window.__csp), [], path);
  }
  // An inline script, as an injected one would be, doesn't run.
  await p.goto(server.url + "/");
  assert.equal(await p.evaluate(() => { const s = document.createElement("script"); s.textContent = "window.__ran = 1"; document.body.append(s); return window.__ran; }), undefined);
  assert.equal((await fetch(server.url + "/api/config")).headers.get("content-security-policy"), null, "the API's pages keep their own");
  await p.close();
});

test("the homepage leads with its headline, Get started for free, and the app's billable amount over its calendar; then how it works, the work log, documents, pricing, a last call", async () => {
  const p = await page({ width: 1280 });
  await p.goto(server.url + "/");
  assert.equal((await p.innerText("h1")).replace(/\s+/g, " ").trim(), "Automatic time tracking, from session to invoice.");
  assert.match(await p.textContent(".hero .lead"), /records your Claude Code and Codex sessions, organizes your work by client/);
  const main = await p.textContent("main");
  assert.doesNotMatch(main, /all (your|of your) (work|time|hours)|everything you do|workday, automatically/i, "never claims all work is recorded");
  assert.doesNotMatch(main, /coding sessions|coding agent|software developers|work reports?\b/i, "not only for code; no document Workstub doesn't make");
  assert.doesNotMatch(await p.getAttribute("meta[name=description]", "content"), /coding sessions/);
  assert.ok(await p.getByRole("link", { name: "Get started for free" }).first().isVisible());
  // The picture is the app itself (the Overview's unbilled amount over the Work log's month and a
  // picked day), sharp on a retina screen, in AVIF and WebP; the copy beside it.
  const shot = async (q) => p.$eval(q, (i) => ({ src: i.currentSrc, w: i.getBoundingClientRect().width, x: i.getBoundingClientRect().left, natural: i.naturalWidth, alt: i.alt, ok: i.complete && i.naturalWidth > 0 }));
  await p.waitForFunction(() => [...document.images].filter((i) => i.closest(".hero")).every((i) => i.complete));
  const hero = await shot(".hero picture img");
  assert.ok(hero.ok, "loaded");
  assert.match(hero.src, /\/img\/hero-desktop-\d+\.(avif|webp)$/);
  assert.ok(hero.w >= 560, `${hero.w}px wide`);
  assert.ok(hero.x > (await p.$eval(".hero h1", (h) => h.getBoundingClientRect().right)), "beside the copy");
  assert.match(hero.alt, /^Workstub: \$[\d,]+\.\d\d CAD unbilled[\s\S]*Work log/);
  for (const t of ["image/avif", "image/webp"]) assert.equal(await p.locator(`.hero picture source[type='${t}']`).count(), 2, t);
  // The order of the page.
  const order = await p.$$eval("main > section, main > div.band", (es) => es.map((e) => e.id || e.className));
  assert.deepEqual(order, ["product", "band", "install", "log", "demo", "pricing", "faq", "start"]);
  assert.deepEqual(await p.$$eval("#install ol.steps > li > h3", (h) => h.map((x) => x.textContent.trim())), ["Record", "Organize", "Review", "Invoice"]);
  assert.equal((await p.textContent("#demo h2")).trim(), "From work log to invoice.");
  for (const q of ["#log picture img", "#demo .papers .invoice img", "#demo .papers .sheet img"]) assert.ok(await p.$eval(q, (i) => i.alt.length > 20), q);
  assert.ok(await p.$("#demo a[href='/verify']"), "the proof, checked at /verify");
  assert.equal(await p.getAttribute("#start a.btn-primary", "href"), "#install");
  // Pricing is what it was: Free at $0, Professional at US$19 a month, the same features.
  assert.deepEqual(await p.$$eval("#pricing li", (li) => li.map((l) => l.textContent.trim())), ["Automatic recording and sync", "Hours and earnings, in your agent", "Hosted MCP and API", "Document previews, marked PREVIEW", "Timesheets and invoices", "A proof in each document", "Emailed to you each billing cycle", "The web app"]);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("on a phone, the homepage shows the app as on a phone, its amount first, under Get started for free, and the invoice large", async () => {
  const p = await page({ width: 390 });
  await p.goto(server.url + "/");
  await p.waitForFunction(() => [...document.images].filter((i) => i.closest(".hero")).every((i) => i.complete));
  const img = await p.$eval(".hero picture img", (i) => ({ src: i.currentSrc, top: i.getBoundingClientRect().top, w: i.getBoundingClientRect().width }));
  assert.match(img.src, /\/img\/hero-phone-\d+\.(avif|webp)$/);
  assert.ok(img.top > (await p.$eval(".hero .actions", (a) => a.getBoundingClientRect().bottom)), "under the call to action");
  assert.ok(img.w >= 300, `${img.w}px wide`);
  assert.ok(await p.getByRole("link", { name: "Get started for free" }).first().isVisible());
  assert.ok(img.top < 900 * 1.2, `the picture starts ${img.top}px down`);
  const inv = await p.$eval(".papers .invoice img", (i) => ({ src: i.getAttribute("src"), w: i.getBoundingClientRect().width }));
  assert.equal(inv.src, "/samples/preview/invoice.webp");
  assert.ok(inv.w >= 300, `invoice ${inv.w}px wide`);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
  assert.deepEqual(p.errors, []);
  await p.close();
});
