// Google Analytics loads only after a yes, never for browsers that ask not to be tracked, and
// credits the ad that brought the visit even when the yes comes on a later page.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, page, startServer } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

// Google is never contacted; requests to it are recorded and answered empty.
async function watched(opts) {
  const p = await page(opts);
  p.google = [];
  await p.route(/google-analytics\.com|googletagmanager\.com/, (r) => { p.google.push(r.request().url()); r.fulfill({ status: 200, body: "" }); });
  return p;
}
const layer = (p) => p.evaluate(() => (window.dataLayer || []).map((a) => Array.from(a)));

test("nothing loads before a yes; no means nothing, on every page after", async () => {
  const p = await watched();
  await p.goto(server.url + "/?utm_source=reddit&utm_campaign=launch");
  await p.waitForSelector("#ws-consent");
  assert.deepEqual(p.google, []);
  assert.equal(await p.evaluate(() => document.cookie), "");
  await p.getByRole("button", { name: "No" }).click();
  await p.goto(server.url + "/docs");
  await p.waitForTimeout(300);
  assert.equal(await p.$("#ws-consent"), null);
  assert.deepEqual(p.google, []);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("a yes on a later page still credits the ad, and events go through", async () => {
  const p = await watched({ width: 390 });
  await p.goto(server.url + "/?utm_source=reddit&utm_medium=paid&utm_campaign=launch");
  await p.getByLabel("More links").click();
  await p.click(".more-menu a[href='/docs']");
  await p.waitForURL(/\/docs/);
  await p.getByRole("button", { name: "Yes" }).click();
  await p.waitForTimeout(200);
  assert.equal(p.google.length, 1);
  const config = (await layer(p)).find((a) => a[0] === "config");
  assert.equal(config[1], "G-WR1DBD96KG");
  assert.match(config[2].page_location, /utm_source=reddit&utm_medium=paid&utm_campaign=launch/);

  await p.goto(server.url + "/");
  await p.click("#install [data-copy=install] >> visible=true");
  await p.waitForTimeout(100);
  const l = await layer(p);
  assert.ok(!(l.find((a) => a[0] === "config")[2].page_location || "").includes("utm"), "only the first page carries the landing");
  assert.ok(l.some((a) => a[0] === "event" && a[1] === "install_click"), "copying an install command counts");

  // A "Start free trial" link counts, with the page it was on and nothing else. (The link is
  // kept from leaving the page so its dataLayer can be read.)
  await p.evaluate(() => document.addEventListener("click", (e) => e.preventDefault()));
  await p.click("#pricing [data-track=trial_click]");
  const trial = (await layer(p)).find((a) => a[0] === "event" && a[1] === "trial_click");
  assert.deepEqual(trial?.[2], { page: "/" });

  // The switch on the privacy page takes the yes back.
  await p.goto(server.url + "/privacy");
  await p.click("[data-consent]");
  await p.waitForLoadState();
  const before = p.google.length;
  await p.goto(server.url + "/terms");
  await p.waitForTimeout(200);
  assert.equal(p.google.length, before);
  await p.close();
});

test("Global Privacy Control: never asked, never loaded", async () => {
  const p = await watched();
  await p.addInitScript(() => Object.defineProperty(navigator, "globalPrivacyControl", { get: () => true }));
  await p.goto(server.url + "/");
  await p.waitForTimeout(300);
  assert.equal(await p.$("#ws-consent"), null);
  await p.goto(server.url + "/privacy");
  await p.waitForTimeout(200);
  assert.equal(await p.isVisible("[data-consent]"), false, "nothing to switch");
  assert.deepEqual(p.google, []);
  await p.close();
});

// Where the visitor is (Vercel's geolocation headers, which only Vercel can set): asked in the
// EU/EEA, the UK, Switzerland and Québec, and when the country is unknown; elsewhere Google
// Analytics loads at once; only GPC or Do Not Track keeps it off.
const geo = async (headers) => (await fetch(server.url + "/api/geo", { headers })).json();
test("the banner is only for the EU/EEA, the UK, Switzerland, Québec and unknown places", async () => {
  assert.deepEqual(await geo({}), { banner: true }, "no country: ask");
  for (const c of ["FR", "DE", "IE", "NO", "IS", "LI", "GB", "CH"]) assert.equal((await geo({ "x-vercel-ip-country": c })).banner, true, c);
  assert.equal((await geo({ "x-vercel-ip-country": "CA", "x-vercel-ip-country-region": "QC" })).banner, true, "Québec");
  assert.equal((await geo({ "x-vercel-ip-country": "CA" })).banner, true, "Canada, province unknown");
  for (const [c, r] of [["US", "CA"], ["CA", "ON"], ["CA", "BC"], ["JP", ""], ["BR", "SP"]]) assert.equal((await geo({ "x-vercel-ip-country": c, "x-vercel-ip-country-region": r })).banner, false, `${c}-${r}`);
});

test("outside those places: analytics loads without a banner and the privacy page has no switch", async () => {
  const p = await watched();
  await p.setExtraHTTPHeaders({ "x-vercel-ip-country": "CA", "x-vercel-ip-country-region": "ON" });
  await p.goto(server.url + "/?utm_source=reddit");
  await p.waitForFunction(() => typeof window.gtag === "function");
  assert.equal(await p.$("#ws-consent"), null);
  assert.equal(p.google.length, 1);
  assert.match((await layer(p)).find((a) => a[0] === "config")[2].page_location, /utm_source=reddit/);
  await p.goto(server.url + "/privacy");
  await p.waitForFunction(() => typeof window.gtag === "function");
  assert.equal(await p.isVisible("[data-consent]"), false);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("where it asks: before an answer no switch; after one, the privacy page's switch turns it on and off", async () => {
  const p = await watched();
  await p.setExtraHTTPHeaders({ "x-vercel-ip-country": "FR" });
  await p.goto(server.url + "/privacy");
  await p.waitForSelector("#ws-consent");
  assert.equal(await p.isVisible("[data-consent]"), false, "the bar asks; no switch beside it");
  await p.getByRole("button", { name: "No" }).click();
  await p.waitForSelector("[data-consent]", { state: "visible" });
  assert.equal(await p.textContent("[data-consent]"), "Analytics: off");
  await p.click("[data-consent]");
  await p.waitForFunction(() => document.querySelector("[data-consent]")?.textContent === "Analytics: on");
  assert.equal(p.google.length, 1);
  await p.click("[data-consent]");
  await p.waitForLoadState();
  await p.goto(server.url + "/docs");
  await p.waitForTimeout(200);
  assert.equal(p.google.length, 1, "nothing loads once turned off");
  assert.equal(await p.$("#ws-consent"), null);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("in the EU, or with no country known, it asks first", async () => {
  for (const headers of [{ "x-vercel-ip-country": "FR" }, { "x-vercel-ip-country": "CA", "x-vercel-ip-country-region": "QC" }, {}]) {
    const p = await watched();
    await p.setExtraHTTPHeaders(headers);
    await p.goto(server.url + "/");
    await p.waitForSelector("#ws-consent");
    assert.deepEqual(p.google, [], JSON.stringify(headers));
    await p.close();
  }
});

test("the switch is on the privacy page only, not in any footer", async () => {
  for (const path of ["/", "/docs", "/docs/sync", "/verify", "/terms", "/contact", "/account"]) {
    const html = await (await fetch(server.url + path)).text();
    assert.ok(!html.includes("data-consent"), path);
  }
  const privacy = await (await fetch(server.url + "/privacy")).text();
  assert.match(privacy, /<section[^>]*id="analytics"|id="analytics"[\s\S]*data-consent/);
  assert.ok(!/<footer[\s\S]*data-consent[\s\S]*<\/footer>/.test(privacy), "not in the privacy page's footer either");
});
