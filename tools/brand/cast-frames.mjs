// Renders an asciinema v2 recording frame by frame in a real terminal emulator (xterm.js in
// Chromium, through Playwright), in the brand's terminal colors. Writes <out>/NNNN.png and
// <out>/frames.json ([{ file, ms }]) for gif.py to assemble.
//   node tools/brand/cast-frames.mjs <cast> <out> <path to @xterm/xterm> [--fps 12] [--idle 1.5] [--hold 8] [--scale 1]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const [cast, out, xterm] = process.argv.slice(2);
const opt = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const fps = opt("fps", 12), idle = opt("idle", 1.5), hold = opt("hold", 8), scale = opt("scale", 1);
mkdirSync(out, { recursive: true });

const [head, ...lines] = readFileSync(cast, "utf8").trim().split("\n");
const { width: cols, height: rows } = JSON.parse(head);
// Event times with pauses longer than `idle` cut to `idle`, as asciinema plays them.
let last = 0, shift = 0;
const events = lines.map((l) => JSON.parse(l)).filter(([, k]) => k === "o").map(([t, , d]) => {
  if (t - last > idle) shift += t - last - idle;
  last = t;
  return { t: t - shift, d };
});

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: scale });
await page.setContent(`<!doctype html><html><head><style>${readFileSync(join(xterm, "css/xterm.css"), "utf8")}
body{margin:0;background:#12382b}
#frame{display:inline-block;margin:0;padding:18px 20px;background:#12382b;}
.xterm-viewport{overflow:hidden!important}
</style></head><body><div id="frame"><div id="t"></div></div>
<script>${readFileSync(join(xterm, "lib/xterm.js"), "utf8")}</script></body></html>`);
await page.evaluate(({ cols, rows }) => {
  window.term = new Terminal({ cols, rows, fontFamily: "'DejaVu Sans Mono', monospace", fontSize: 16, lineHeight: 1.0, cursorBlink: false, allowProposedApi: true,
    theme: { background: "#12382b", foreground: "#e5f2ea", cursor: "#f5c542", black: "#12382b", red: "#e0826f", green: "#8fd19e", yellow: "#f5c542", blue: "#7fb4e6", magenta: "#d09be0", cyan: "#7fd1c9", white: "#e5f2ea",
      brightBlack: "#9dbfad", brightRed: "#f0a090", brightGreen: "#b0e3bd", brightYellow: "#f8d670", brightBlue: "#a3cbf0", brightMagenta: "#e2bdec", brightCyan: "#a6e2dc", brightWhite: "#ffffff" } });
  term.open(document.getElementById("t"));
}, { cols, rows });
const write = (d) => page.evaluate((d) => new Promise((ok) => term.write(d, ok)), d);
const frame = page.locator("#frame");

const frames = [];
const step = 1000 / fps;
let i = 0, prev = null;
const end = events.at(-1).t * 1000;
for (let ms = 0; ms <= end + step; ms += step) {
  let wrote = false;
  while (i < events.length && events[i].t * 1000 <= ms) { await write(events[i++].d); wrote = true; }
  if (!wrote && prev) { prev.ms += step; continue; }
  const file = `${String(frames.length).padStart(4, "0")}.png`;
  await frame.screenshot({ path: join(out, file) });
  prev = { file, ms: step };
  frames.push(prev);
}
prev.ms += hold * 1000;
writeFileSync(join(out, "frames.json"), JSON.stringify(frames));
await browser.close();
console.log(`${frames.length} frames, ${(frames.reduce((s, f) => s + f.ms, 0) / 1000).toFixed(1)} s`);
