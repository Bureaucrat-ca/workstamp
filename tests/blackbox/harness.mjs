// Black-box harness: runs Workstub the way a user does. A real server process (server/dev.mjs
// --fake: Stripe, email and storage faked), the real CLI and hook as subprocesses, each with its
// own ~/.workstub, and a real browser for the site. Tests see only what a user could see:
// command output, files, emails in the fake mailbox, HTTP answers and rendered pages.
//
// Time: server.advance(ms) moves the server's clock and, through tests/blackbox/clock.mjs loaded
// into every CLI run, the clock of every user of that server, so schedules come due and plans
// and sign-ins lapse the way they would days later.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_GSI } from "../../server/fakes.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const CLOCK = join(ROOT, "tests/blackbox/clock.mjs");
const CRASH = join(ROOT, "tests/blackbox/crash.mjs");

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
      const res = await fetch(ready.url + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
  };
}

// A user: their own home folder, work folder, documents folder and CLI pointed at the server.
export function user(server) {
  const dir = mkdtempSync(join(tmpdir(), "ws-user-"));
  // The agents' own folders (their transcripts, for workstub import) are the user's too, never this computer's.
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), WORKSTUB_OUT: join(dir, "out"), WORKSTUB_API: server?.url ?? "http://127.0.0.1:9", WORKSTUB_PUBLIC_KEY: server?.pub ?? "", CLAUDE_CONFIG_DIR: join(dir, "claude"), CODEX_HOME: join(dir, "codex") };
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
  const record = ({ id, cwd, start, minutes, files = [] }) => {
    const r = spawnSync("node", [join(ROOT, "tests/sample.mjs"), id, cwd, new Date(start).toISOString(), String(minutes), ...files], { env, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  const hook = (agent, payload) => spawnSync("sh", [join(ROOT, "hooks/record.sh"), agent], { input: JSON.stringify(payload), env, encoding: "utf8" });
  // The hook at a given time, with the computer's UTC offset then (z).
  const hookAt = (agent, payload, ms, z) => spawnSync("sh", [join(ROOT, "hooks/record.sh"), agent], { input: JSON.stringify(payload), env: { ...env, WORKSTUB_NOW: new Date(ms).toISOString(), WORKSTUB_OFFSET: z }, encoding: "utf8" });
  // A whole session as a coding agent would report it, at real times spaced by `gapMin` minutes.
  const session = (agent, id, cwd, files) => {
    hook(agent, { session_id: id, cwd, hook_event_name: "SessionStart", source: "startup" });
    hook(agent, { session_id: id, cwd, hook_event_name: "UserPromptSubmit", prompt: "do the thing" });
    for (const f of files) hook(agent, { session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: f } });
    hook(agent, { session_id: id, cwd, hook_event_name: "Stop" });
    hook(agent, { session_id: id, cwd, hook_event_name: "SessionEnd", reason: "exit" });
  };
  return { dir, env, out: join(dir, "out"), ws, run, crashAfter, typed, hook, hookAt, session, record, work };
}

// Signs a user in through the CLI, reading the code from the fake mailbox.
export async function signIn(server, u, email) {
  const start = u.ws("login", email);
  if (start.code !== 0) throw new Error(start.out);
  const mail = await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json();
  return u.ws("login", "--code", mail.code);
}

// Starts Workstub Professional through the CLI and completes the fake Stripe Checkout.
export async function startPlan(server, u) {
  const r = u.ws("plan", "--start");
  const url = /https?:\/\/\S+/.exec(r.out)?.[0];
  if (!url) throw new Error(r.out);
  const done = await fetch(url, { redirect: "manual" });
  if (done.status !== 303) throw new Error("checkout failed " + done.status);
  return url;
}

let browser;
export async function page({ width = 1280, height = 900 } = {}) {
  const { chromium } = await import("playwright");
  browser ||= await chromium.launch();
  const p = await browser.newPage({ viewport: { width, height } });
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  p.on("console", (m) => m.type() === "error" && !/fonts\.g/.test(m.text()) && p.errors.push(m.text()));
  // Google's sign-in script, faked: its button signs in through the fake Google (server/fakes.mjs).
  await p.route("https://accounts.google.com/**", (r) => r.fulfill({ contentType: "text/javascript", body: FAKE_GSI }));
  return p;
}
export const closeBrowser = async () => { await browser?.close(); browser = null; };
