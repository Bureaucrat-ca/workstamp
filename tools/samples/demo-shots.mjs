import { chromium } from "/home/nprimeau/projects/workstub/node_modules/playwright/index.mjs";
const [base, w] = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: +w, height: 900 } });
await p.addInitScript(() => localStorage.setItem("ws-consent", "no"));
await p.goto(base + "/");
for (const k of ["edit", "make"]) { await p.click(`#dt-${k}`); await p.locator(`#demo-${k} summary`).click(); await p.locator("#demo").screenshot({ path: `wip/demo-${k}@${w}.png` }); }
await p.locator("#install").screenshot({ path: `wip/install@${w}.png` });
await b.close();
