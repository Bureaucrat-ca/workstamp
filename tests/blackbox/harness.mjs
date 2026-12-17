// Black-box harness: runs Workstub the way a user does. A real server process (server/dev.mjs
// --fake: Stripe, email and storage faked), the real helper and hook as subprocesses, each with its
// own Workstub folder, and a real browser for the site. Tests see only what a user could see:
// command output, files, emails in the fake mailbox, HTTP answers and rendered pages.
//
// Time: server.advance(ms) moves the server's clock and, through tests/blackbox/clock.mjs loaded
// into every CLI run, the clock of every user of that server, so schedules come due and plans
// and sign-ins lapse the way they would days later.
import "../tmp.mjs";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_GSI } from "../../server/fakes.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const CLOCK = join(ROOT, "tests/blackbox/clock.mjs");
const CRASH = join(ROOT, "tests/blackbox/crash.mjs");

// A server doesn't keep its test file running, and stops with it: with a --test-name-pattern that
// matches nothing in a file, its after() never stopped the server and the run hung for hours.
const running = new Set();
process.on("exit", () => { for (const proc of running) proc.kill(); });

export async function startServer() {
  const proc = spawn("node", [join(ROOT, "server/dev.mjs"), "0", "--fake"], { stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  const ready = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("server didn't start:\n" + log)), 10_000);
    proc.stdout.on("data", (d) => {
      log += d;
      const url = /listening (\S+)/.exec(log)?.[1];
      const pub = /public-key (\S+)/.exec(log)?.[1];
      if (url && pub) { clearTimeout(t); resolve({ url, pub }); }
    });
    proc.stderr.on("data", (d) => (log += d));
    proc.on("exit", (c) => reject(new Error(`server exited ${c}:\n${log}`)));
  });
  running.add(proc);
  for (const handle of [proc, proc.stdout, proc.stderr]) handle.unref();
  let offset = 0;
  return {
    ...ready,
    offset: () => offset,
    now: () => new Date(Date.now() + offset),
    advance: async (ms) => { await fetch(`${ready.url}/fake/clock?add=${ms}`); offset += ms; },
    stop: () => proc.kill(),
    log: () => log,
    fake: async (path) => (await fetch(ready.url + path, { redirect: "manual" })),
    api: async (method, path, body, token) => {
      // The server never closes an idle connection (server/dev.mjs), so none is reused as it closes.
      const res = await fetch(ready.url + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
  };
}

// A user: their own Workstub folder, work folder and helper pointed at the server.
export function user(server) {
  const dir = mkdtempSync(join(tmpdir(), "ws-user-"));
  // The agents' own folders (their transcripts, for workstub import) are the user's too, never this computer's.
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), WORKSTUB_API: server?.url ?? "http://127.0.0.1:9", WORKSTUB_PUBLIC_KEY: server?.pub ?? "", CLAUDE_CONFIG_DIR: join(dir, "claude"), CODEX_HOME: join(dir, "codex"), WORKSTUB_NO_CATCHUP: "1", WORKSTUB_UPDATE_URL: `${server?.url ?? "http://127.0.0.1:9"}/fake/release` };
  // Set up already (the setup skill has run): a session start asks who it is for.
  mkdirSync(env.WORKSTUB_HOME, { recursive: true });
  writeFileSync(join(env.WORKSTUB_HOME, "setup-done"), "2026-12-01T00:00:00.000Z\n");
  const work = (name) => { const p = join(dir, "work", name); mkdirSync(p, { recursive: true }); return p; };
  const clocked = () => (server?.offset() ? { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS || ""} --import ${CLOCK}`.trim(), WORKSTUB_TEST_CLOCK: String(server.offset()) } : env);
  // run({ input, env }, ...args): with what is typed (stdin) and extra environment.
  const run = ({ input, env: extra = {} } = {}, ...args) => {
    const r = spawnSync(join(ROOT, "bin/workstub"), args, { cwd: dir, env: { ...clocked(), ...extra }, input, encoding: "utf8", timeout: 30_000 });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const ws = (...args) => run({}, ...args);
  // A run killed right after the server answers a request to this path, as if the computer
  // crashed then (tests/blackbox/crash.mjs).
  const crashAfter = (path, ...args) => run({ env: { NODE_OPTIONS: `${clocked().NODE_OPTIONS || ""} --import ${CRASH}`.trim(), WORKSTUB_TEST_CRASH_AFTER: path } }, ...args);
  // A command answering its questions as if typed in a terminal (WORKSTUB_TTY=1), one line each.
  const typed = (lines, ...args) => {
    const r = spawnSync(join(ROOT, "bin/workstub"), args, { cwd: dir, env: { ...clocked(), WORKSTUB_TTY: "1" }, input: lines.map((l) => l + "\n").join(""), encoding: "utf8", timeout: 30_000 });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  // A session with real duration (billable time), its events at the given times.
  // described: false leaves it with no description (tests/sample.mjs describes it otherwise).
  const record = ({ id, cwd, start, minutes, files = [], described = true }) => {
    const r = spawnSync("node", [join(ROOT, "tests/sample.mjs"), id, cwd, new Date(start).toISOString(), String(minutes), ...files], { env: { ...env, WORKSTUB_SAMPLE_VIA_HOOK: "1", ...(described ? {} : { WORKSTUB_SAMPLE_UNDESCRIBED: "1" }) }, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  const hook = (agent, payload) => spawnSync("sh", [join(ROOT, "hooks/record.sh"), agent], { input: JSON.stringify(payload), env, encoding: "utf8" });
  // The hook at a given time, with the computer's UTC offset then (z).
  const hookAt = (agent, payload, ms, z) => spawnSync("sh", [join(ROOT, "hooks/record.sh"), agent], { input: JSON.stringify(payload), env: { ...env, WORKSTUB_NOW: new Date(ms).toISOString(), WORKSTUB_OFFSET: z }, encoding: "utf8" });
  // A whole session as a coding agent would report it, its events a minute apart and ending now,
  // so it has time recorded (a session of no time makes no entry).
  const session = (agent, id, cwd, files) => {
    const events = [
      { session_id: id, cwd, hook_event_name: "SessionStart", source: "startup" },
      { session_id: id, cwd, hook_event_name: "UserPromptSubmit", prompt: "do the thing" },
      ...files.map((f) => ({ session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: f } })),
      { session_id: id, cwd, hook_event_name: "Stop" },
      { session_id: id, cwd, hook_event_name: "SessionEnd", reason: "exit" },
    ];
    hooks(agent, events);
  };
  // Hook events a minute apart, the last one now, so the session has time recorded.
  const hooks = (agent, events) => {
    const t0 = Date.now() - events.length * 60e3;
    events.forEach((p, i) => spawnSync("sh", [join(ROOT, "hooks/record.sh"), agent], { input: JSON.stringify(p), env: { ...env, WORKSTUB_NOW: new Date(t0 + (i + 1) * 60e3).toISOString() }, encoding: "utf8" }));
  };
  return { dir, env, clocked, codeFile: join(dir, "home", "recovery-code.txt"), ws, run, crashAfter, typed, hook, hookAt, hooks, session, record, work };
}

// Signs a user's computer in the way the helper does it: `workstub login` prints the browser
// sign-in page; the "browser" here enters the email, then the code from the fake mailbox, and
// follows the redirect back to the helper on 127.0.0.1. Returns the helper's { code, out }.
export async function signIn(server, u, email) {
  const proc = spawn(join(ROOT, "bin/workstub"), ["login", "--no-browser"], { cwd: u.dir, env: u.clocked(), stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  proc.stdout.on("data", (d) => (out += d));
  proc.stderr.on("data", (d) => (out += d));
  const exited = new Promise((ok) => proc.on("exit", (code) => ok(code)));
  const url = await new Promise((ok, fail) => {
    const t = setInterval(() => { const m = /https?:\/\/\S+\/oauth\/authorize\S+/.exec(out); if (m) { clearInterval(t); ok(m[0]); } }, 20);
    exited.then(() => { clearInterval(t); fail(new Error(out)); });
  });
  if (new URL(url).searchParams.get("scope") !== "device") { proc.kill(); throw new Error(`the helper must ask for scope device: ${url}`); }
  const page = await fetch(url, { redirect: "manual" });
  const html = await page.text();
  const nonce = /name="nonce" value="([^"]+)"/.exec(html)?.[1];
  if (!nonce) throw new Error(html);
  const cookie = page.headers.get("set-cookie").split(";")[0];
  const post = (body) => fetch(server.url + "/oauth/authorize", { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie }, body: new URLSearchParams(body).toString() });
  await post({ nonce, email });
  const mail = await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json();
  const back = await post({ nonce, email, code: mail.code });
  if (back.status !== 302) throw new Error(await back.text());
  await fetch(back.headers.get("location"));
  return { code: await exited, out };
}

// The account's session token, as the helper keeps it after signing in.
export const sessionOf = (u) => JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8")).session;
// The account's API, called with that session (what the MCP server and scripts do).
export const accountApi = (server, u) => async (method, path, body) => {
  const r = await server.api(method, path, body, sessionOf(u));
  return r;
};

// A site session for the account the user's computer is signed in to: signed in on
// workstub.dev/account with an emailed code, as billing, API keys, export and deletion need
// (a computer's session can't do those).
export async function siteSessionOf(server, u, { fresh = false } = {}) {
  const email = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8")).email;
  if (fresh || u.site?.email !== email) u.site = { email, session: await siteSession(server, email) };
  return u.site.session;
}
export async function siteSession(server, email) {
  await server.api("POST", "/api/login", { email });
  const mail = await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json();
  return (await server.api("POST", "/api/login/verify", { email, code: mail.code })).body.session;
}

// Starts Workstub Professional on the account (checkout, then the fake Stripe completes it).
export async function startPlan(server, u) {
  const r = await server.api("POST", "/api/checkout", { plan: "pro" }, await siteSessionOf(server, u));
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  const done = await fetch(r.body.url, { redirect: "manual" });
  if (done.status !== 303) throw new Error("checkout failed " + done.status);
  return r.body.url;
}
export const planTokenOf = async (server, u) => (await server.api("GET", "/api/plan", null, sessionOf(u))).body.token;

let browser;
// locale and colorScheme: the browser's (en-US and light unless given); timezoneId too.
// One font on every machine. The site's --sans starts with Inter and falls back to the system's
// fonts, so a layout measured here (Inter installed or not, other fallbacks) isn't the one CI
// measures. Every test page gets Inter and JetBrains Mono (OFL, from @fontsource-variable, latin
// and latin-ext), served from the page's own origin by the browser (the site's CSP allows only
// 'self'), and --sans/--mono point at them first.
// A character outside those ranges would fall back to a system font: testFontGaps() finds any.
const FONTS = [["inter", "Workstub Test Sans"], ["jetbrains-mono", "Workstub Test Mono"]];
const FONT_RANGES = [];
const FONT_FILES = new Map();
const FONT_CSS = FONTS.map(([pkg, family]) => {
  const dir = join(ROOT, "node_modules/@fontsource-variable", pkg);
  return readFileSync(join(dir, "wght.css"), "utf8").split("@font-face").slice(1)
    .filter((face) => /files\/[\w-]*-latin(-ext)?-wght-normal\.woff2/.test(face))
    .map((face) => {
      const file = /url\(\.\/(files\/[^)]+)\)/.exec(face)[1];
      const range = /unicode-range:\s*([^;]+);/.exec(face)[1];
      for (const r of range.split(",")) { const [a, b = a] = r.trim().slice(2).split("-"); FONT_RANGES.push([parseInt(a, 16), parseInt(b, 16)]); }
      const name = file.slice("files/".length);
      FONT_FILES.set(name, readFileSync(join(dir, file)));
      return `@font-face{font-family:"${family}";font-style:normal;font-display:block;font-weight:100 900;src:url(/__test-fonts/${name}) format("woff2");unicode-range:${range}}`;
    }).join("");
}).join("") + symbols() + `*{--sans:"Workstub Test Sans","Workstub Test Symbols",sans-serif !important;--mono:"Workstub Test Mono","Workstub Test Symbols",monospace !important}` +
  `#ws-consent,#ws-consent button{font-family:"Workstub Test Sans","Workstub Test Symbols",sans-serif !important}.stamp text{font-family:"Workstub Test Mono",monospace !important}`;
// The arrows, ticks and box lines the site uses that those subsets lack: a subset of DejaVu Sans
// (tests/fixtures/fonts, its licence beside it). Add a character there if testFontGaps names one.
function symbols() {
  const chars = "←→↑↓↺│❯✓✗•";
  for (const ch of chars) FONT_RANGES.push([ch.codePointAt(0), ch.codePointAt(0)]);
  FONT_FILES.set("symbols.woff2", readFileSync(join(ROOT, "tests/fixtures/fonts/symbols.woff2")));
  return `@font-face{font-family:"Workstub Test Symbols";font-display:block;src:url(/__test-fonts/symbols.woff2) format("woff2")}`;
}
// Characters on the page (text, and ::before/::after content) that the test fonts don't have.
export const testFontGaps = (p) => p.evaluate((ranges) => {
  let text = document.body?.innerText ?? "";
  for (const e of document.querySelectorAll("body *")) for (const pseudo of ["::before", "::after"]) { const c = getComputedStyle(e, pseudo).content; if (c && c !== "none" && c !== "normal") text += c; }
  const gaps = new Set([...text].filter((ch) => { const c = ch.codePointAt(0); return c > 0x7e && !/\s/.test(ch) && !ranges.some(([a, b]) => c >= a && c <= b); }));
  return [...gaps].map((ch) => `not in the test fonts: ${ch} U+${ch.codePointAt(0).toString(16).toUpperCase()}`);
}, FONT_RANGES);

export async function page({ width = 1280, height = 900, locale, colorScheme, timezoneId } = {}) {
  const { chromium } = await import("playwright");
  browser ||= await chromium.launch();
  const p = await browser.newPage({ viewport: { width, height }, ...(locale ? { locale } : {}), ...(colorScheme ? { colorScheme } : {}), ...(timezoneId ? { timezoneId } : {}) });
  await p.route("**/__test-fonts/*", (r) => r.fulfill({ contentType: "font/woff2", body: FONT_FILES.get(r.request().url().split("/").pop()) }));
  // Requests in flight, for idle(): the page's own fetches (networkidle only covers a page load,
  // not what the app fetches after a hash change).
  await p.addInitScript(() => {
    let busy = 0;
    const fetch0 = window.fetch;
    window.fetch = function (...args) { busy++; return fetch0.apply(this, args).finally(() => setTimeout(() => busy--, 0)); };
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    // Quiet: no request for 150 ms, the frames after that (drawing waits for a frame, and a
    // ResizeObserver's redraw for the one after), and the fonts.
    window.__wsIdle = () => new Promise((resolve) => {
      let quiet = 0;
      const tick = () => { quiet = busy ? 0 : quiet + 1; if (quiet < 3) return setTimeout(tick, 50); frames().then(() => document.fonts.ready).then(() => busy ? window.__wsIdle().then(resolve) : resolve()); };
      tick();
    });
  });
  await p.addInitScript((css) => {
    const add = () => { const s = document.createElement("style"); s.textContent = css; document.documentElement.prepend(s); };
    if (document.documentElement) add();
    else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); add(); } }).observe(document, { childList: true });
  }, FONT_CSS);
  // Every face loaded before a test measures anything (fonts.ready alone resolves before text that
  // the app renders later has asked for them).
  const goto = p.goto.bind(p);
  p.goto = async (...args) => {
    const r = await goto(...args);
    await p.evaluate(() => Promise.all([...document.fonts].filter((f) => f.family.startsWith('"Workstub Test') || f.family.startsWith("Workstub Test")).map((f) => f.load())).then(() => document.fonts.ready)).catch(() => {});
    return r;
  };
  // WORKSTUB_SLOW_CPU=20: the page runs 20 times slower, to find waits that only hold on a fast
  // machine (the 390 px layout test measured rows the app was replacing; see idle()).
  if (process.env.WORKSTUB_SLOW_CPU) await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.WORKSTUB_SLOW_CPU) });
  // A wait that will never end fails in 20 s with what it waited for, not at CI's job timeout.
  p.setDefaultTimeout(20_000 * Number(process.env.WORKSTUB_SLOW_CPU || 1));
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  // Chrome's own error page (a redirect to an address nothing listens on, which some tests wait
  // for) isn't the app: what fails there, like the pinned fonts, isn't an app error.
  p.on("console", (m) => m.type() === "error" && !/fonts\.g/.test(m.text()) && !m.location()?.url?.startsWith("chrome-error:") && !/chrome-error:/.test(m.text()) && p.errors.push(m.text()));
  // Google's sign-in script, faked: its button signs in through the fake Google (server/fakes.mjs).
  await p.route("https://accounts.google.com/**", (r) => r.fulfill({ contentType: "text/javascript", body: FAKE_GSI }));
  return p;
}
// Wait until the page has finished: no request in flight, drawing and redrawing done, fonts in.
// Measure after this, not after networkidle or a fixed wait.
export const idle = (p) => p.waitForFunction(() => window.__wsIdle ? window.__wsIdle().then(() => true) : true, null, { polling: "raf" }).then(() => {});
export const closeBrowser = async () => { await browser?.close(); browser = null; };
