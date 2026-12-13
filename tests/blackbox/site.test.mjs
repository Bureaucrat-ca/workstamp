// The site in a real browser, served with the API by the local server.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, page, startServer } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const PAGES = ["/", "/docs", "/account", "/privacy", "/terms", "/contact"];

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

test("a visitor signs in on the site, buys Team, and manages the plan", async () => {
  const p = await page({ width: 390 });
  await p.goto(server.url + "/");
  await p.getByRole("link", { name: "Start with Team" }).click();
  await p.waitForURL(/\/account/);
  await p.fill("#email", "web@example.com");
  await p.getByRole("button", { name: "Send code" }).click();
  await p.waitForSelector("#code:visible");
  const { code } = await (await server.fake("/fake/mail?to=web@example.com")).json();
  await p.fill("#code", "000000");
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForSelector("#err:has-text('isn')");
  await p.fill("#code", code);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForSelector("text=Signed in as web@example.com");
  await p.check("#yearly");
  await p.click("[data-plan=team]");
  await p.waitForURL(/\/account\?paid=1/);
  await p.waitForSelector("#plan-title:has-text('Team')");
  assert.match(await p.textContent("#plan-text"), /Active until/);
  await p.click("#manage");
  await p.waitForSelector("#plan-title:has-text('Choose a plan')");
  await p.click("#out");
  await p.waitForSelector("#email:visible");
  // The one wrong code above is answered 400; the browser logs that, nothing else may fail.
  assert.deepEqual(p.errors, ["Failed to load resource: the server responded with a status of 400 (Bad Request)"]);
  await p.close();
});
