// Black-box harness: runs Workstamp the way a user does. A real server process (server/dev.mjs
// --fake: Stripe, email and storage faked), the real CLI and hook as subprocesses, each with its
// own ~/.workstamp, and a real browser for the site. Tests see only what a user could see:
// command output, files, HTTP answers and rendered pages.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;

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
  return {
    ...ready,
    stop: () => proc.kill(),
    log: () => log,
    fake: async (path) => (await fetch(ready.url + path, { redirect: "manual" })),
    api: async (method, path, body, token) => {
      const res = await fetch(ready.url + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
  };
}

// A user: their own home folder, work folder and CLI pointed at the server.
export function user(server) {
  const dir = mkdtempSync(join(tmpdir(), "ws-user-"));
  const env = { ...process.env, WORKSTAMP_HOME: join(dir, "home"), WORKSTAMP_API: server?.url ?? "http://127.0.0.1:9", WORKSTAMP_PUBLIC_KEY: server?.pub ?? "" };
  const work = (name) => { const p = join(dir, "work", name); mkdirSync(p, { recursive: true }); return p; };
  const ws = (...args) => {
    const r = spawnSync(join(ROOT, "bin/workstamp"), args, { cwd: dir, env, encoding: "utf8", timeout: 30_000 });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const hook = (agent, payload) => spawnSync("node", [join(ROOT, "hooks/record.mjs"), agent], { input: JSON.stringify(payload), env, encoding: "utf8" });
  // A whole session as a coding agent would report it, at real times spaced by `gapMin` minutes.
  const session = (agent, id, cwd, files) => {
    hook(agent, { session_id: id, cwd, hook_event_name: "SessionStart", source: "startup" });
    hook(agent, { session_id: id, cwd, hook_event_name: "UserPromptSubmit", prompt: "do the thing" });
    for (const f of files) hook(agent, { session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: f } });
    hook(agent, { session_id: id, cwd, hook_event_name: "Stop" });
    hook(agent, { session_id: id, cwd, hook_event_name: "SessionEnd", reason: "exit" });
  };
  return { dir, env, ws, hook, session, work };
}

// Signs a user in through the CLI, reading the code from the fake mailbox.
export async function signIn(server, u, email) {
  const start = u.ws("login", email);
  if (start.code !== 0) throw new Error(start.out);
  const mail = await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json();
  return u.ws("login", "--code", mail.code);
}

// Buys a plan through the CLI and completes the fake Stripe Checkout.
export async function buy(server, u, ...args) {
  const r = u.ws("plan", "--buy", ...args);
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
  return p;
}
export const closeBrowser = async () => { await browser?.close(); browser = null; };
