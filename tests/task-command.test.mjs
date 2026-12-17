// workstub task: the agent names the task it starts, for the client. The line goes through the
// recorder (hooks/record.sh, record.ps1) into the current session's record, chained and locked
// like any event. The session: the agent's own id in the environment (Claude Code
// CLAUDE_CODE_SESSION_ID, Codex CODEX_THREAD_ID) when it has a record here, else the latest
// session still open in the folder the command runs in.
import "./tmp.mjs";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { hook, hookAsync, workstub } from "./recorders.mjs";
import { verifyChain } from "../lib/sessions.mjs";

let dir, env;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ws-task-"));
  env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), WORKSTUB_API: "http://127.0.0.1:9" };
  // This test may itself run inside an agent: its session ids must not leak in.
  for (const k of ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_SESSION_ID"]) delete env[k];
  mkdirSync(env.WORKSTUB_HOME, { recursive: true });
});
const folder = (name) => { const p = join(dir, name); mkdirSync(p, { recursive: true }); return p; };
const ev = (agent, p) => hook(agent, p, env);
const task = (cwd, more = {}, ...args) => workstub(["task", ...args], { cwd, env: { ...env, ...more } });
const records = () => Object.fromEntries(readdirSync(join(env.WORKSTUB_HOME, "records")).flatMap((m) => readdirSync(join(env.WORKSTUB_HOME, "records", m)).filter((f) => f.endsWith(".jsonl")).map((f) => [f.slice(0, -6), readFileSync(join(env.WORKSTUB_HOME, "records", m, f), "utf8").trim().split("\n").map((l) => JSON.parse(l))])));
const tasks = (id) => records()[id].filter((e) => e.ev === "task").map((e) => [e.task, !!e.update]);
const open = (agent, id, cwd) => { ev(agent, { session_id: id, cwd, hook_event_name: "SessionStart", source: "startup" }); ev(agent, { session_id: id, cwd, hook_event_name: "UserPromptSubmit", prompt: "go" }); };

test("the agent's session id names the session: the line lands there, chained; --update renames it", () => {
  const a = folder("acme"), b = folder("beta");
  open("claude-code", "cc-1", a);
  open("claude-code", "cc-2", b); // newer, in another folder
  let r = task(b, { CLAUDE_CODE_SESSION_ID: "cc-1" }, "Fix tax rounding on invoices");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  r = task(b, { CLAUDE_CODE_SESSION_ID: "cc-1" }, "--update", "Fix tax rounding and totals");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(tasks("claude-code-cc-1"), [["Fix tax rounding on invoices", false], ["Fix tax rounding and totals", true]]);
  assert.deepEqual(tasks("claude-code-cc-2"), []);
  assert.ok(verifyChain(records()["claude-code-cc-1"]).ok);
});

test("Codex's thread id names a Codex session", () => {
  const a = folder("acme");
  open("codex", "019b-x", a);
  open("claude-code", "019b-x", a);
  assert.equal(task(a, { CODEX_THREAD_ID: "019b-x" }, "Add French invoices").status, 0);
  assert.deepEqual(tasks("codex-019b-x"), [["Add French invoices", false]]);
  assert.deepEqual(tasks("claude-code-019b-x"), []);
});

test("without an id that has a record here, the latest open session in this folder", () => {
  const a = folder("acme"), b = folder("beta");
  open("claude-code", "older", a);
  open("claude-code", "newest-open", a);
  open("claude-code", "ended", a);
  ev("claude-code", { session_id: "ended", cwd: a, hook_event_name: "SessionEnd", reason: "exit" });
  open("claude-code", "elsewhere", b);
  const r = task(a, { CLAUDE_CODE_SESSION_ID: "an-agent-without-the-plugin" }, "Review the billing code");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(tasks("claude-code-newest-open"), [["Review the billing code", false]]);
  assert.equal(task(folder("nothing"), {}, "Review").status, 1, "no session here");
});

test("a line that isn't one client-facing line is refused, and nothing is written", () => {
  const a = folder("acme");
  open("claude-code", "s", a);
  for (const bad of [[], ["x".repeat(101)], ["Edited /home/dev/acme/src/deploy.sh"], ["two\nlines"], ["--update"]]) {
    const r = task(a, { CLAUDE_CODE_SESSION_ID: "s" }, ...bad);
    assert.equal(r.status, 1, `${JSON.stringify(bad)}: ${r.stdout}`);
    assert.match(r.stderr, /workstub: /);
  }
  assert.deepEqual(tasks("claude-code-s"), []);
});

test("task lines written while the agent's hooks fire keep the chain whole", async () => {
  const a = folder("acme");
  open("claude-code", "busy", a);
  const tool = { session_id: "busy", cwd: a, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" } };
  const lines = ["Fix the deploy script", "Add French invoices", "Update the changelog"];
  await Promise.all([
    ...Array.from({ length: 6 }, () => hookAsync("claude-code", tool, env)),
    ...lines.map((l) => new Promise((done) => { const r = task(a, { CLAUDE_CODE_SESSION_ID: "busy" }, l); assert.equal(r.status, 0, r.stderr); done(); })),
  ]);
  const rec = records()["claude-code-busy"];
  assert.ok(verifyChain(rec).ok);
  assert.equal(rec.length, 2 + 6 + 3);
  assert.deepEqual(tasks("claude-code-busy").map(([t]) => t).sort(), [...lines].sort());
});
