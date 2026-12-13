// Full-page screenshots of given paths at given widths; reports page-level horizontal overflow.
import { chromium } from "/home/nprimeau/projects/workstub/node_modules/playwright/index.mjs";
const [base, out, widths, ...paths] = process.argv.slice(2);
const b = await chromium.launch();
for (const w of widths.split(",")) for (const path of paths) {
  const ctx = await b.newContext({ viewport: { width: +w, height: 900 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("ws-consent", "no"); } catch {} });
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.goto(base + path); await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); } scrollTo(0, 0); }); await p.waitForTimeout(400);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const name = (path === "/" ? "home" : path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "")) + "@" + w;
  await p.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  console.log(name, "overflow", over, errs.length ? errs : "");
  await ctx.close();
}
await b.close();
