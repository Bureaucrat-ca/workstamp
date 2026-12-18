// The site's pictures of the app, taken from the real app on the demo workspace (tests/demo):
// the Work log on a picked day, on a desktop and a phone, and the Overview's week and clients, as
// PNGs at twice their size, for scripts/site-images.py to make the site's AVIF and WebP. Also, with --all, the screens for a review:
// the Overview (desktop, phone, dark), an empty Overview and the Work log.
//   WORKSTUB_DEV=1 sh scripts/with-tmp.sh node tests/demo/shots.mjs <out dir> [--all]
// Always the same month (November 2026), day and time zone, so the pictures only change when the
// app does.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { accountApi, signIn, siteSessionOf, startPlan, startServer, user } from "../blackbox/harness.mjs";
import { seedDemo } from "./seed.mjs";

const MONTH = "2026-11", DAY = "2026-11-09", ZONE = "America/Toronto";
const [out, all] = [process.argv[2], process.argv.includes("--all")];
if (!out) throw new Error("usage: node tests/demo/shots.mjs <out dir> [--all]");
mkdirSync(out, { recursive: true });
const { chromium } = await import("playwright");

const server = await startServer(), u = user(server);
await seedDemo(server, u, { month: MONTH });
// The pictures show a month's work as it is once reviewed: the one session left to assign is assigned.
const api = accountApi(server, u);
const { entries } = (await api("GET", `/v1/entries?from=${MONTH}-01&to=${MONTH}-30`)).body;
for (const e of entries.filter((x) => x.client === null)) await api("PATCH", `/v1/entries/${encodeURIComponent(e.key)}`, { client: "Personal projects", billable: false });
const browser = await chromium.launch();

async function shot(who, { width, height = 900, hash, theme = "light", name, clip, now }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: theme, timezoneId: ZONE, locale: "en-US" });
  if (now) await ctx.addInitScript(`{ const T = ${Date.parse(now)}, D = Date; globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } }; }`);
  const p = await ctx.newPage(), errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(server.url + "/contact");
  await p.evaluate(([s, t]) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); localStorage.setItem("ws-theme", t); }, [await siteSessionOf(server, who), theme]);
  await p.goto(server.url + "/app" + hash);
  await p.waitForLoadState("networkidle");
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(400);
  const area = clip ? await clip(p) : undefined;
  await p.screenshot({ path: join(out, `${name}.png`), fullPage: !area, ...(area ? { clip: area } : {}) });
  if (errors.length) throw new Error(`${name}: ${errors.join("; ")}`);
  await ctx.close();
  console.log(name);
}
// From the Month and List tabs to the end of the day's work, the app's own margins kept.
const workArea = (pad = 16) => async (p) => {
  const top = await p.locator("[data-view=work] .subtabs").boundingBox(), cal = await p.locator("#w-cal-box").boundingBox(), dayBox = await p.locator("#w-day").boundingBox();
  const x = Math.min(top.x, cal.x) - pad, y = top.y - pad, right = Math.max(cal.x + cal.width, dayBox.x + dayBox.width) + pad;
  const bottom = Math.max(cal.y + cal.height, dayBox.y + dayBox.height) + pad;
  return { x, y, width: right - x, height: bottom - y };
};
// A phone: the month's calendar and the picked day, down to its time strip.
const phoneArea = async (p) => {
  const cal = await p.locator("#w-cal-box").boundingBox(), ticks = await p.locator("#w-day .ticks").boundingBox();
  return { x: 0, y: cal.y - 12, width: 390, height: ticks.y + ticks.height - cal.y + 28 };
};

// "Today" in the pictures: the day after the picked one, late afternoon.
const now = "2026-11-10T17:30:00-05:00";
await shot(u, { width: 1440, height: 1000, hash: `#work/${DAY}`, name: "worklog-desktop", clip: workArea(), now });
await shot(u, { width: 390, height: 1600, hash: `#work/${DAY}`, name: "worklog-phone", clip: phoneArea, now });
// The Overview's week and clients, on the month's third Friday evening: a full week behind it.
// The server on the same evening, so the billing cycle the Overview counts is November's.
const friday = "2026-11-20T17:30:00-05:00";
await server.advance(Date.parse(friday) - server.now().getTime());
await shot(u, { width: 1280, height: 1400, hash: "#overview", name: "overview-week", now: friday, clip: async (p) => {
  const a = await p.locator("#o-week").boundingBox(), b = await p.locator("#o-clients").boundingBox(), pad = 16;
  return { x: a.x - pad, y: Math.min(a.y, b.y) - pad, width: b.x + b.width - a.x + 2 * pad, height: Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y) + 2 * pad };
} });
if (all) {
  const empty = user(server);
  await signIn(server, empty, "new@example.com");
  await startPlan(server, empty);
  await shot(u, { width: 1440, hash: "#overview", name: "overview-desktop", now: friday });
  await shot(u, { width: 390, hash: "#overview", name: "overview-phone", now: friday });
  await shot(u, { width: 1440, hash: "#overview", theme: "dark", name: "overview-desktop-dark", now: friday });
  await shot(empty, { width: 1440, hash: "#overview", name: "overview-empty", now });
  await shot(u, { width: 1440, hash: `#work/${DAY}`, name: "worklog-day", now });
}
await browser.close();
server.stop();
