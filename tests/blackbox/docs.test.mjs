// The docs and the public pages in a real browser: a page per topic with a sidebar on wide
// screens and a menu on phones, copyable code, the old one-page anchors taken to their new page,
// nothing wider than the screen from 320 to 1440 pixels, and the analytics question on every page.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { GROUPS, OLD_ANCHORS } from "../../scripts/docs-site.mjs";
import { closeBrowser, page, startServer } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const DOCS = ["/docs", ...GROUPS.flatMap(([, s]) => s).map((s) => `/docs/${s}`)];
const PUBLIC = ["/", "/account", "/privacy", "/terms", "/contact", "/verify", ...DOCS];
const noConsent = (p) => p.addInitScript(() => localStorage.setItem("ws-consent", "no"));

test("each docs page has its own URL, the sidebar marks it, and every link in it resolves", async () => {
  const p = await page({ width: 1280 });
  await noConsent(p);
  for (const path of DOCS) {
    const res = await p.goto(server.url + path);
    assert.equal(res.status(), 200, path);
    assert.ok(await p.isVisible(".docs-side"), `${path}: sidebar`);
    assert.equal(await p.isVisible(".docs-menu"), false, `${path}: no phone menu on a desktop`);
    assert.equal(await p.$eval(".docs-side [aria-current=page]", (a) => a.getAttribute("href")), path);
    assert.equal(await p.$$eval("h1", (h) => h.length), 1, path);
  }
  const links = await p.$$eval(".docs-side a", (as) => as.map((a) => a.getAttribute("href")));
  assert.deepEqual(links, DOCS);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("on a phone, the docs menu opens, reaches every page and closes", async () => {
  const p = await page({ width: 390 });
  await noConsent(p);
  await p.goto(server.url + "/docs/install");
  assert.equal(await p.isVisible(".docs-side"), false);
  await p.click(".docs-menu summary");
  await p.locator(".docs-menu").getByRole("link", { name: "Status line" }).click();
  await p.waitForURL(/\/docs\/status-line$/);
  assert.match(await p.textContent(".docs-menu summary"), /Status line/);
  assert.equal(await p.$eval(".docs-menu", (d) => d.open), false);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("code on the docs copies with one click", async () => {
  const p = await page({ width: 1280 });
  await noConsent(p);
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await p.goto(server.url + "/docs/claude-code");
  await p.locator(".pre .copy").first().click();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), "/plugin marketplace add bureaucrat-ca/workstub\n/plugin install workstub@workstub");
  await p.waitForSelector(".pre .copy.done");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("the old one-page anchors open their topic's page", async () => {
  const p = await page({ width: 390 });
  await noConsent(p);
  for (const [a, to] of Object.entries(OLD_ANCHORS)) {
    await p.goto(server.url + "/docs#" + a);
    await p.waitForURL((u) => u.pathname + u.hash === to, { timeout: 5000 });
  }
  // The old file name too.
  await p.goto(server.url + "/docs.html#statusline");
  await p.waitForURL(/\/docs\/status-line$/);
  assert.deepEqual(p.errors, []);
  await p.close();
});

for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1440]) test(`at ${width}px no public page is wider than the screen`, async () => {
  const p = await page({ width });
  await noConsent(p);
  for (const path of PUBLIC) {
    await p.goto(server.url + path);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${path} overflows at ${width}px`);
  }
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("the analytics question comes on the docs pages too, fits a phone, and No is kept", async () => {
  const p = await page({ width: 320 });
  await p.route(/google-analytics\.com|googletagmanager\.com/, (r) => r.fulfill({ status: 200, body: "" }));
  await p.goto(server.url + "/docs/sync");
  await p.waitForSelector("#ws-consent");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await p.getByRole("button", { name: "No" }).click();
  await p.goto(server.url + "/docs/integrity");
  await p.waitForTimeout(300);
  assert.equal(await p.$("#ws-consent"), null);
  assert.match(await p.textContent("[data-consent]"), /Analytics: off/);
  assert.deepEqual(p.errors, []);
  await p.close();
});
