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
  await p.click("a[href='/docs']");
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

  await p.goto(server.url + "/");
  // The footer link takes the yes back.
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
  await p.click("[data-consent]");
  assert.equal(await p.$("#ws-consent"), null);
  assert.deepEqual(p.google, []);
  await p.close();
});
