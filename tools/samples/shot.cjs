// usage: node shot.cjs <url> <out.png> <width> [fullPage=1] [height]
const { chromium } = require("/home/nprimeau/projects/workstamp/node_modules/playwright");
(async () => {
  const [url, out, w, full = "1", h = "800"] = process.argv.slice(2);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  const errs = []; p.on("console", m => m.type() === "error" && errs.push(m.text())); p.on("pageerror", e => errs.push(String(e)));
  await p.goto(url, { waitUntil: "networkidle" });
  await p.evaluate(() => { document.querySelectorAll("img[loading=lazy]").forEach(i => i.loading = "eager"); });
  await p.waitForTimeout(300);
  const ov = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await p.screenshot({ path: out, fullPage: full === "1" });
  console.log(out, "overflow", ov, errs.join("|"));
  await b.close();
})();
