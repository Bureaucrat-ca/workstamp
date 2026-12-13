import { chromium } from "/home/nprimeau/projects/workstub/node_modules/playwright/index.mjs";
const [url] = process.argv.slice(2);
const b = await chromium.launch();
for (const w of [1280, 390]) {
  const p = await b.newPage({ viewport: { width: w, height: 900 } }); const errs = [];
  p.on("console", (m) => m.type() === "error" && errs.push(m.text())); p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(url); await p.waitForSelector("#w-rows tr, #w-none:not([hidden])");
  await p.fill("#w-from", "2026-11-01"); await p.fill("#w-to", "2026-11-30"); await p.dispatchEvent("#w-filter", "change");
  await p.waitForTimeout(500);
  await p.screenshot({ path: `wip/app-work@${w}.png`, fullPage: true });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await p.click("#tab-make"); await p.fill("#m-from", "2026-11-01"); await p.fill("#m-to", "2026-11-30"); await p.dispatchEvent("#m-range", "change"); await p.waitForTimeout(600);
  await p.screenshot({ path: `wip/app-make@${w}.png`, fullPage: true });
  await p.click("#tab-settings"); await p.waitForTimeout(400);
  await p.screenshot({ path: `wip/app-settings@${w}.png`, fullPage: true });
  console.log(w, "overflow", over, errs);
  await p.close();
}
await b.close();
