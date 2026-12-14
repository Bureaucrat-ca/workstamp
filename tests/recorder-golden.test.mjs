// Every recorder writes the same bytes: record.sh + record.awk (macOS, Linux, Git Bash) and
// record.ps1 (Windows PowerShell 5.1 and PowerShell 7), run directly and through the commands in
// hooks/claude-hooks.json and hooks/codex-hooks.json, against tests/fixtures/recorder/golden.json.
// WORKSTUB_GOLDEN=update node --test tests/recorder-golden.test.mjs rewrites golden.json from
// record.sh after an intended change; review its diff.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { verifyChain } from "../lib/sessions.mjs";
import { cases } from "./fixtures/recorder/cases.mjs";
import { WIN, fakeBinary, powershells, recorders, systemOffset } from "./recorders.mjs";
import { realpathSync } from "node:fs";
import { hookCommand, viaHook } from "../lib/import.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const GOLDEN = join(ROOT, "tests", "fixtures", "recorder", "golden.json");
const update = process.env.WORKSTUB_GOLDEN === "update";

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
  for (const [name, text] of Object.entries(c.files || {})) writeFileSync(join(home, name), text);
  const stdout = [];
  for (const s of c.steps) {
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

  test(`${recorder.name}: records go to .workstub in the user's home folder (%USERPROFILE% on Windows)`, () => {
    const user = mkdtempSync(join(tmpdir(), "Zoë Ünï "));
    const env = { WORKSTUB_HOME: "", HOME: user, USERPROFILE: user, WORKSTUB_NOW: "2026-12-08T15:00:00.000Z", WORKSTUB_OFFSET: "-0500" };
    const r = recorder.run("codex", JSON.stringify({ session_id: "h", hook_event_name: "Stop" }), env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(Object.keys(walk(join(user, ".workstub", "records"))), ["2026-12/codex-h.jsonl"]);
  });

  test(`${recorder.name}: with Workstub Professional, a session start runs workstub sync in the background`, async () => {
    const home = freshHome();
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "account.json"), JSON.stringify({ email: "a@example.com", plan: "x" }));
    const env = { WORKSTUB_HOME: home, WORKSTUB_DEV: "1", WORKSTUB_API: "http://127.0.0.1:9", WORKSTUB_NOW: "", WORKSTUB_OFFSET: "" };
    const t0 = Date.now();
    const r = recorder.run("codex", JSON.stringify({ session_id: "pro", hook_event_name: "Stop" }), env);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(Date.now() - t0 < 15_000, "the hook didn't wait for sync");
    // The sync can't reach the (fake) account; what it says lands in sync.log.
    const log = join(home, "sync.log");
    for (let i = 0; i < 120 && !(existsSync(log) && readFileSync(log, "utf8").trim()); i++) await new Promise((ok) => setTimeout(ok, 250));
    assert.match(readFileSync(log, "utf8"), /workstub|account|fetch|connect/i);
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
    assert.ok(ran.toLowerCase().startsWith(realpathSync(home).toLowerCase() + " "), `ran in ${ran}`);
    assert.match(ran, /sync --quiet$/);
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
