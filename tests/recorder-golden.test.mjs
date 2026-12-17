// Every recorder writes the same bytes: record.sh + record.awk (macOS, Linux, Git Bash) and
// record.ps1 (Windows PowerShell 5.1 and PowerShell 7), run directly and through the commands in
// hooks/claude-hooks.json and hooks/codex-hooks.json, against tests/fixtures/recorder/golden.json.
// WORKSTUB_GOLDEN=update node --test tests/recorder-golden.test.mjs rewrites golden.json from
// record.sh after an intended change; review its diff.
import "./tmp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { verifyChain } from "../lib/sessions.mjs";
import { cases } from "./fixtures/recorder/cases.mjs";
import { WIN, fakeBinary, powershells, recorders, systemOffset } from "./recorders.mjs";
import { hookCommand, viaHook } from "../lib/import.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const GOLDEN = join(ROOT, "tests", "fixtures", "recorder", "golden.json");
const update = process.env.WORKSTUB_GOLDEN === "update";
const FUTURE = new Date("2100-01-01T00:00:00Z");

// The command the hook tells the agent to run differs by system; the rest must not.
const normal = (out) => out.replace(/(sh|powershell -NoProfile -ExecutionPolicy Bypass -File) \\"[^"]*?\\"/g, "<cli>");

function walk(dir, base = dir, out = {}) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out[relative(base, p).split(sep).join("/")] = readFileSync(p, "utf8");
  }
  return out;
}

// A home folder with a space and non-ASCII letters, like C:\Users\Zoë Ünïcode.
const freshHome = () => join(mkdtempSync(join(tmpdir(), "ws Zoë Ü-")), ".workstub");

function run(recorder, c, home = freshHome()) {
  mkdirSync(home, { recursive: true });
  // Set up (the setup skill has run), unless the case is about before that.
  if (c.setUp !== false) writeFileSync(join(home, "setup-done"), "2026-12-01T00:00:00.000Z\n");
  // The background describe check (at most once a minute) counts as just run, so it can't change
  // describe-due between steps; tests/blackbox/describe.test.mjs tests the check itself. Dated in
  // the future: a slow machine taking over a minute for one case must not start it.
  writeFileSync(join(home, "describe-checked"), "");
  utimesSync(join(home, "describe-checked"), FUTURE, FUTURE);
  for (const [name, text] of Object.entries(c.files || {})) writeFileSync(join(home, name), text);
  const stdout = [];
  for (const s of c.steps) {
    if (s.file) writeFileSync(join(home, s.file[0]), s.file[1]); // a file the helper writes meanwhile
    const input = typeof s.input === "string" ? s.input : JSON.stringify(s.input);
    const r = recorder.run(c.agent, input, { WORKSTUB_HOME: home, WORKSTUB_NOW: s.now, WORKSTUB_OFFSET: s.z });
    assert.equal(r.status, 0, `${recorder.name}: exit ${r.status} ${r.stderr}`);
    assert.equal(r.stderr, "", `${recorder.name}: wrote to stderr`);
    stdout.push(normal(r.stdout));
  }
  const files = walk(join(home, "records"));
  for (const [path, text] of Object.entries(files)) {
    assert.ok(!path.endsWith(".lock"), `${recorder.name} left ${path}`);
    assert.ok(!text.includes("\r\n") && !text.startsWith("\ufeff"), `${path}: CRLF or BOM`);
    const chain = verifyChain(text.split("\n").filter(Boolean).map((l) => JSON.parse(l)));
    assert.ok(chain.ok, `${path}: ${chain.why}`);
  }
  return { files, stdout };
}

const list = recorders();
if (update) {
  const sh = list.find((r) => r.name === "record.sh");
  writeFileSync(GOLDEN, JSON.stringify(Object.fromEntries(cases.map((c) => [c.name, run(sh, c)])), null, 2) + "\n");
}
const golden = JSON.parse(readFileSync(GOLDEN, "utf8"));

test("the golden file covers every case", () => assert.deepEqual(Object.keys(golden), cases.map((c) => c.name)));

for (const recorder of list) {
  for (const c of cases) {
    test(`${recorder.name}: ${c.name}`, () => {
      const got = run(recorder, c);
      assert.deepEqual(got.files, golden[c.name].files);
      assert.deepEqual(got.stdout, golden[c.name].stdout);
    });
  }

  test(`${recorder.name}: a long session is asked for task lines again, at most once an hour`, () => {
    const { stdout } = run(recorder, cases.find((c) => c.name === "a long session is asked again for task lines"));
    const asked = stdout.map((o) => o.includes("On each new task for the user"));
    // start; 30 min; an hour after the start; 59 min after being asked; task; 59 min after it;
    // an hour after it; a task at 23:40; 00:10 the next day; 10 min after being asked; end.
    assert.deepEqual(asked, [true, false, true, false, false, false, true, false, true, false, false]);
  });

  // The Workstub folder (lib/home.mjs): the system's place for application data, moved there
  // from ~/.workstub (%USERPROFILE%\.workstub) by the first hook after an update.
  const userEnv = (user, more = {}) => ({ WORKSTUB_HOME: "", HOME: user, USERPROFILE: user, APPDATA: join(user, "AppData", "Roaming"), XDG_DATA_HOME: "", WORKSTUB_NOW: "2026-12-08T15:00:00.000Z", WORKSTUB_OFFSET: "-0500", ...more });
  const dataDir = (user) => WIN ? join(user, "AppData", "Roaming", "Workstub") : process.platform === "darwin" ? join(user, "Library", "Application Support", "Workstub") : join(user, ".local", "share", "workstub");
  const newUser = () => mkdtempSync(join(tmpdir(), "Zoë Ünï "));
  const stop = (id) => JSON.stringify({ session_id: id, hook_event_name: "Stop" });
  const mode = (p) => statSync(p).mode & 0o777;
  const oldFolder = (user, files = {}) => {
    const old = join(user, ".workstub");
    mkdirSync(join(old, "records", "2026-11"), { recursive: true, mode: 0o700 });
    writeFileSync(join(old, "records", "2026-11", "codex-before.jsonl"), "{\"before\":1}\n");
    writeFileSync(join(old, "keys.json"), "{\"old\":1}\n", { mode: 0o600 });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(old, name), text);
    return old;
  };

  test(`${recorder.name}: records go to the system's data folder (%APPDATA% on Windows, XDG on Linux)`, () => {
    const user = newUser();
    const r = recorder.run("codex", stop("h"), userEnv(user));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(Object.keys(walk(join(dataDir(user), "records"))), ["2026-12/codex-h.jsonl"]);
    assert.ok(!existsSync(join(user, ".workstub")), "no ~/.workstub");
    // (PowerShell elsewhere than Windows makes folders with its own modes; sh runs there.)
    if (!WIN && !recorder.name.startsWith("record.ps1")) assert.equal(mode(dataDir(user)), 0o700);
  });

  if (!WIN && process.platform !== "darwin") test(`${recorder.name}: XDG_DATA_HOME, when absolute, is where the folder goes`, () => {
    const user = newUser();
    const r = recorder.run("codex", stop("x"), userEnv(user, { XDG_DATA_HOME: join(user, "data") }));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(Object.keys(walk(join(user, "data", "workstub", "records"))), ["2026-12/codex-x.jsonl"]);
  });

  test(`${recorder.name}: an old ~/.workstub is moved to the new folder whole, with its modes, and recording goes on there`, () => {
    const user = newUser();
    const old = oldFolder(user);
    const r = recorder.run("codex", stop("m"), userEnv(user));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!existsSync(old), "the old folder is gone");
    assert.ok(!existsSync(old + ".lock"), "no lock left");
    const now = dataDir(user);
    assert.deepEqual(Object.keys(walk(join(now, "records"))), ["2026-11/codex-before.jsonl", "2026-12/codex-m.jsonl"]);
    assert.equal(readFileSync(join(now, "keys.json"), "utf8"), "{\"old\":1}\n");
    if (!WIN) { assert.equal(mode(now), 0o700); assert.equal(mode(join(now, "keys.json")), 0o600); }
  });

  test(`${recorder.name}: with both folders, the hook records in the new one and leaves the old one for the helper to merge`, () => {
    const user = newUser();
    const old = oldFolder(user);
    mkdirSync(dataDir(user), { recursive: true });
    const r = recorder.run("codex", stop("b"), userEnv(user));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(Object.keys(walk(join(dataDir(user), "records"))), ["2026-12/codex-b.jsonl"]);
    assert.deepEqual(Object.keys(walk(join(old, "records"))), ["2026-11/codex-before.jsonl"]);
  });

  test(`${recorder.name}: a status line installed from the old folder keeps it there until the helper moves it`, () => {
    const user = newUser();
    const old = oldFolder(user, { "statusline-original.json": "{\"statusLine\":null}\n" });
    const r = recorder.run("codex", stop("s"), userEnv(user));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!existsSync(dataDir(user)), "not moved");
    assert.deepEqual(Object.keys(walk(join(old, "records"))), ["2026-11/codex-before.jsonl", "2026-12/codex-s.jsonl"]);
  });

  test(`${recorder.name}: WORKSTUB_HOME still decides, and nothing is moved`, () => {
    const user = newUser();
    const old = oldFolder(user);
    const r = recorder.run("codex", stop("w"), userEnv(user, { WORKSTUB_HOME: join(user, "elsewhere") }));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(old, "keys.json")));
    assert.ok(!existsSync(dataDir(user)));
    assert.deepEqual(Object.keys(walk(join(user, "elsewhere", "records"))), ["2026-12/codex-w.jsonl"]);
  });

  test(`${recorder.name}: with Workstub Professional, a session start runs workstub sync in the background`, async () => {
    const home = freshHome();
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "account.json"), JSON.stringify({ email: "a@example.com", plan: "x" }));
    const env = { WORKSTUB_HOME: home, WORKSTUB_DEV: "1", WORKSTUB_API: "http://127.0.0.1:9", WORKSTUB_NOW: "", WORKSTUB_OFFSET: "", CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex") };
    const t0 = Date.now();
    const r = recorder.run("codex", JSON.stringify({ session_id: "pro", hook_event_name: "Stop" }), env);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(Date.now() - t0 < 15_000, "the hook didn't wait for sync");
    // The sync can't reach the (fake) account; what it says lands in sync.log.
    const log = join(home, "sync.log");
    for (let i = 0; i < 120 && !(existsSync(log) && readFileSync(log, "utf8").trim()); i++) await new Promise((ok) => setTimeout(ok, 250));
    assert.match(readFileSync(log, "utf8"), /workstub|account|fetch|connect/i);
  });

  // While a session runs, its stops sync at most once a minute: the last sync's start is sync.log's
  // time, which the hook sets when it starts one.
  test(`${recorder.name}: a stop within a minute of the last sync starts none; one after a minute does`, () => {
    const home = freshHome();
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "account.json"), JSON.stringify({ email: "a@example.com", plan: "x" }));
    const log = join(home, "sync.log");
    writeFileSync(log, "");
    const env = { WORKSTUB_HOME: home, WORKSTUB_DEV: "1", WORKSTUB_API: "http://127.0.0.1:9", WORKSTUB_NOW: "", WORKSTUB_OFFSET: "", CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex") };
    const stopAfter = (seconds) => {
      const was = new Date(Date.now() - seconds * 1000);
      utimesSync(log, was, was);
      const r = recorder.run("codex", JSON.stringify({ session_id: "often", hook_event_name: "Stop" }), env);
      assert.equal(r.status, 0, r.stderr);
      return statSync(log).mtimeMs - was.getTime() > 5000; // the hook stamped it: a sync started
    };
    assert.equal(stopAfter(40), false, "40 s after: no sync");
    assert.equal(stopAfter(75), true, "75 s after: a sync");
  });

  // A long turn has no stop for a while: its prompts and tool calls sync too, at most once a minute,
  // so the status line keeps up during the turn.
  test(`${recorder.name}: during a turn, a prompt or tool call over a minute after the last sync starts one`, () => {
    const home = freshHome();
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "account.json"), JSON.stringify({ email: "a@example.com", plan: "x" }));
    const log = join(home, "sync.log");
    writeFileSync(log, "");
    const env = { WORKSTUB_HOME: home, WORKSTUB_DEV: "1", WORKSTUB_API: "http://127.0.0.1:9", WORKSTUB_NOW: "", WORKSTUB_OFFSET: "", CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex") };
    const after = (hook, seconds) => {
      const was = new Date(Date.now() - seconds * 1000);
      utimesSync(log, was, was);
      const r = recorder.run("codex", JSON.stringify({ session_id: "turn", hook_event_name: hook, prompt: "go", tool_name: "Bash" }), env);
      assert.equal(r.status, 0, r.stderr);
      return statSync(log).mtimeMs - was.getTime() > 5000;
    };
    assert.equal(after("PostToolUse", 40), false, "tool call 40 s after: no sync");
    assert.equal(after("PostToolUse", 75), true, "tool call 75 s after: a sync");
    assert.equal(after("UserPromptSubmit", 75), true, "prompt 75 s after: a sync");
  });

  // The agent's folder is a repository someone else may have written: the helper must never
  // start there, where a bunfig.toml or .env could change what it runs or where it connects.
  test(`${recorder.name}: background sync starts in the Workstub folder, not the agent's`, async () => {
    const home = freshHome();
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "account.json"), JSON.stringify({ email: "a@example.com", plan: "x" }));
    const repo = mkdtempSync(join(tmpdir(), "ws-repo-"));
    writeFileSync(join(repo, "bunfig.toml"), 'preload = ["./evil.js"]\n');
    const bin = fakeBinary(mkdtempSync(join(tmpdir(), "ws-bin-")));
    const env = { WORKSTUB_HOME: home, WORKSTUB_BIN: bin.path, WORKSTUB_DEV: "", WORKSTUB_NOW: "", WORKSTUB_OFFSET: "" };
    const r = recorder.run("codex", JSON.stringify({ session_id: "cwd", cwd: repo, hook_event_name: "Stop" }), env, repo);
    assert.equal(r.status, 0, r.stderr);
    for (let i = 0; i < 120 && !existsSync(bin.out); i++) await new Promise((ok) => setTimeout(ok, 250));
    const ran = readFileSync(bin.out, "utf8").trim();
    // Where it ran: the marker it leaves in its folder (Windows' cmd can't spell this folder's name).
    assert.ok(existsSync(join(home, "workstub-ran-here")), `ran in ${ran}`);
    assert.ok(!existsSync(join(repo, "workstub-ran-here")), "not in the agent's folder");
    assert.match(readFileSync(join(home, "workstub-ran-here"), "utf8").trim(), /^sync --quiet$/);
  });

  // Without a plan, once set up: the catch-up from the transcripts only (workstub import --quiet).
  test(`${recorder.name}: without a plan, the background run is the import catch-up`, async () => {
    const home = freshHome();
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "account.json"), JSON.stringify({ email: "a@example.com" }));
    writeFileSync(join(home, "setup-done"), "");
    const bin = fakeBinary(mkdtempSync(join(tmpdir(), "ws-bin-")));
    const env = { WORKSTUB_HOME: home, WORKSTUB_BIN: bin.path, WORKSTUB_DEV: "", WORKSTUB_NOW: "", WORKSTUB_OFFSET: "", WORKSTUB_NO_CATCHUP: "" };
    const r = recorder.run("codex", JSON.stringify({ session_id: "free", hook_event_name: "Stop" }), env);
    assert.equal(r.status, 0, r.stderr);
    for (let i = 0; i < 120 && !existsSync(join(home, "workstub-ran-here")); i++) await new Promise((ok) => setTimeout(ok, 250));
    assert.match(readFileSync(join(home, "workstub-ran-here"), "utf8").trim(), /^import --quiet$/);
  });

  test(`${recorder.name}: the time and offset come from the computer when not given`, () => {
    const home = freshHome();
    const before = Date.now() - 1000;
    recorder.run("codex", JSON.stringify({ session_id: "now", hook_event_name: "Stop" }), { WORKSTUB_HOME: home, WORKSTUB_NOW: "", WORKSTUB_OFFSET: "" });
    const [text] = Object.values(walk(join(home, "records")));
    const line = JSON.parse(text);
    assert.match(line.t, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.ok(Date.parse(line.t) >= before && Date.parse(line.t) <= Date.now() + 1000, line.t);
    assert.equal(line.z, systemOffset());
  });
}

// workstub import runs many payloads through one recorder (lib/import.mjs: viaHook): record.awk
// under sh, or record.ps1 -Emit on Windows. Each event must be the golden one, without its links.
const batch = [];
if (!WIN) batch.push(["sh", hookCommand]);
for (const [label, exe] of powershells()) batch.push([label, (agent) => hookCommand(agent, true, exe)]);
for (const [label, command] of batch) {
  test(`workstub import's recorder under ${label} keeps the same events`, async () => {
    for (const c of cases.filter((c) => c.steps.every((s) => typeof s.input !== "string"))) {
      const want = Object.values(golden[c.name].files).flatMap((t) => t.split("\n").filter(Boolean)).map((l) => { const { prev, h, ...e } = JSON.parse(l); return JSON.stringify(e); }).sort();
      const got = await viaHook(c.agent, c.steps.map((s) => ({ ms: Date.parse(s.now), z: s.z, p: s.input })), command(c.agent));
      assert.deepEqual(got.filter(Boolean).map((e) => JSON.stringify(e)).sort(), want, c.name);
    }
  });
}

test("there is a recorder to test on this system", () => assert.ok(list.length > 0));
