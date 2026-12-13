import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";

const BIN = new URL("../bin/workstamp", import.meta.url).pathname;
const HOOK = new URL("../hooks/record.mjs", import.meta.url).pathname;
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "ws-cli-")); process.env.WORKSTAMP_HOME = join(dir, "home"); });
const ws = (...a) => spawnSync(BIN, a, { cwd: dir, env: process.env, encoding: "utf8" });
const hook = (p) => spawnSync("node", [HOOK, "claude-code"], { input: JSON.stringify(p), env: process.env });

function session(id, cwd, files) {
  hook({ session_id: id, cwd, hook_event_name: "SessionStart" });
  for (const f of files) hook({ session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: f } });
  hook({ session_id: id, cwd, hook_event_name: "SessionEnd" });
}

test("sessions in a client's folder make a report that verifies, and tampering is caught", () => {
  session("one", "/work/northwind/app", ["src/pay.ts"]);
  session("two", "/work/northwind/api", ["export.py"]);
  session("three", "/work/other", ["x.ts"]);
  assert.match(ws("client", "add", "northwind", "/work/northwind", "--rate", "110").stdout, /northwind: \/work\/northwind at 110\/h/);

  const log = ws("log", "--client", "northwind").stdout;
  assert.match(log, /2 sessions/);
  assert.doesNotMatch(log, /other/);

  const id = log.match(/(s_[0-9a-f]{6})/)[1];
  assert.match(ws("summary", id, "Fixed", "duplicate", "charges").stdout, /summary saved/);

  const r = ws("report", "--client", "northwind", "--out", "nw.md");
  assert.equal(r.status, 0, r.stderr);
  const md = readFileSync(join(dir, "nw.md"), "utf8");
  assert.match(md, /Fixed duplicate charges/);
  assert.match(readFileSync(join(dir, "nw.csv"), "utf8"), /^date,session,hours,work/);

  const ok = ws("verify", "nw.md");
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /2 records match/);

  // Later events in the same session do not invalidate an earlier report.
  hook({ session_id: "one", cwd: "/work/northwind/app", hook_event_name: "Stop" });
  assert.equal(ws("verify", "nw.md").status, 0);

  // Dropping a session from the report breaks the root.
  writeFileSync(join(dir, "cut.md"), md.replace(/\n[^\n]*claude-code-two[^\n]*/, ""));
  assert.match(ws("verify", "cut.md").stdout, /root does not match/);

  // Editing a stored record is caught.
  const file = md.match(/(claude-code-one) /)[1];
  const path = spawnSync("sh", ["-c", `ls ${process.env.WORKSTAMP_HOME}/records/*/${file}.jsonl`], { encoding: "utf8" }).stdout.trim();
  writeFileSync(path, readFileSync(path, "utf8").replace("src/pay.ts", "src/other.ts"));
  const bad = ws("verify", "nw.md");
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /✗/);
  assert.equal(ws("verify").status, 1);
});

test("an empty install explains what to do", () => {
  assert.match(ws("log").stdout, /No sessions recorded yet/);
  assert.match(ws("client", "list").stdout, /No clients yet/);
  assert.equal(ws("nonsense").status, 1);
});
