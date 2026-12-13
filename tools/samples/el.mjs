import { chromium } from "/home/nprimeau/projects/workstub/node_modules/playwright/index.mjs";
const [url, out] = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 680, height: 400 }, deviceScaleFactor: 1 });
await p.goto(url); await p.screenshot({ path: out, fullPage: true }); await b.close();
