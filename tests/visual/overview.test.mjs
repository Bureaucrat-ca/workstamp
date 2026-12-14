// Screenshots of the Overview and Analytics compared with committed ones (tests/visual/baselines),
// pixel by pixel with a small tolerance. Pages use the harness's pinned test fonts, but glyph
// rasterising still differs between machines, so CI skips this unless WORKSTUB_VISUAL=1 (and
// `npm run blackbox:ci` doesn't run it). What runs everywhere is tests/blackbox/overview.test.mjs.
//
//   npm run visual                              compare
//   WORKSTUB_VISUAL_UPDATE=1 npm run visual     write new baselines (look at them first)
//
// The server's and the browser's clocks are fixed (AT, America/Toronto), so dates don't move.
process.env.TZ = "America/Toronto";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { closeBrowser, idle, page as newPage, startServer } from "../blackbox/harness.mjs";
import { seedState } from "../blackbox/states.mjs";

const AT = new Date("2026-12-14T15:00:00-05:00");
const DIR = new URL("./baselines/", import.meta.url).pathname, OUT = new URL("./out/", import.meta.url).pathname;
const UPDATE = process.env.WORKSTUB_VISUAL_UPDATE === "1";
const skip = process.env.CI && process.env.WORKSTUB_VISUAL !== "1" ? "CI's fonts differ: set WORKSTUB_VISUAL=1 to run" : false;
// A pixel differs when a channel moves by more than 24 of 255; a shot passes with at most 0.3% of
// its pixels different (antialiasing, a caret).
const CHANNEL = 24, SHARE = 0.003;
const SHOTS = { "multi-client": ["light", "dark"], "multi-currency": ["light"], huge: ["light", "dark"], "manual-only": ["light"] };

let server; const seeded = {};
before(async () => {
  if (skip) return;
  server = await startServer();
  await server.advance(AT.getTime() - Date.now());
  for (const name of Object.keys(SHOTS)) seeded[name] = await seedState(server, name);
});
after(async () => { server?.stop(); await closeBrowser(); });

// The share of pixels that differ between two PNGs, measured in the browser (no image library).
async function diff(p, a, b) {
  return p.evaluate(async ([a, b, ch]) => {
    const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = "data:image/png;base64," + src; });
    const [x, y] = await Promise.all([load(a), load(b)]);
    if (x.width !== y.width || x.height !== y.height) return { size: `${x.width}x${x.height} vs ${y.width}x${y.height}`, share: 1 };
    const px = (i) => { const c = new OffscreenCanvas(i.width, i.height).getContext("2d"); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; };
    const [d1, d2] = [px(x), px(y)];
    let n = 0;
    for (let k = 0; k < d1.length; k += 4) if (Math.abs(d1[k] - d2[k]) > ch || Math.abs(d1[k + 1] - d2[k + 1]) > ch || Math.abs(d1[k + 2] - d2[k + 2]) > ch) n++;
    return { share: n / (d1.length / 4) };
  }, [a.toString("base64"), b.toString("base64"), CHANNEL]);
}

for (const [name, themes] of Object.entries(SHOTS)) for (const colorScheme of themes) test(`${name}, ${colorScheme}: Overview and Analytics look as they did`, { skip }, async () => {
  mkdirSync(DIR, { recursive: true }); mkdirSync(OUT, { recursive: true });
  const p = await newPage({ width: 1440, colorScheme, locale: "en-CA", timezoneId: "America/Toronto" });
  await p.clock.setFixedTime(AT);
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, seeded[name].session);
  const bad = [];
  for (const route of colorScheme === "dark" ? ["overview", "overview/analytics"] : ["overview", "overview/analytics", "overview/analytics/time", "overview/analytics/clients"]) {
    await p.goto(`${server.url}/app#${route}`);
    if (route === "overview") await p.waitForSelector("#o-body:not([hidden])");
    else await p.waitForFunction((v) => document.querySelector("#n-body")?.dataset.nview === v && !document.querySelector("#n-body").hidden && document.querySelector("#analysis").getAttribute("aria-busy") === "false", route.split("/")[2] || "earnings");
    await idle(p);
    for (const width of [390, 1440]) {
      await p.setViewportSize({ width, height: 900 });
      await idle(p);
      const file = `${name}-${route.replaceAll("/", "-")}-${width}-${colorScheme}.png`;
      const shot = await p.screenshot({ fullPage: true, animations: "disabled", caret: "hide" });
      if (UPDATE || !existsSync(join(DIR, file))) { writeFileSync(join(DIR, file), shot); continue; }
      const d = await diff(p, readFileSync(join(DIR, file)), shot);
      if (d.share > SHARE) { writeFileSync(join(OUT, file), shot); bad.push(`${file}: ${d.size || `${(d.share * 100).toFixed(2)}% of pixels differ`} (new one in tests/visual/out/)`); }
    }
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(p.errors, []);
  await p.close();
});
