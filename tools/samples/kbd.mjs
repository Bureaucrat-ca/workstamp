import { chromium } from "/home/nprimeau/projects/workstub/node_modules/playwright/index.mjs";
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.addInitScript(() => localStorage.setItem("ws-consent", "no"));
await p.goto("http://127.0.0.1:8791/");
const seq = [];
for (let i = 0; i < 16; i++) { await p.keyboard.press("Tab"); seq.push(await p.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); return `${a.tagName}.${a.className} "${(a.textContent || a.getAttribute("aria-label") || "").trim().slice(0, 30)}" outline=${s.outlineStyle}`; })); }
console.log(seq.join("\n"));
await p.keyboard.press("Enter"); await p.waitForTimeout(200);
await p.screenshot({ path: "wip/focus.png" });
await b.close();
