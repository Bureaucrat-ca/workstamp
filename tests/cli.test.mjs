import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { recordSession } from "./sample.mjs";

const BIN = new URL("../bin/workstamp", import.meta.url).pathname;
const HOOK = new URL("../hooks/record.sh", import.meta.url).pathname;
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "ws-cli-")); process.env.WORKSTAMP_HOME = join(dir, "home"); process.env.WORKSTAMP_OUT = join(dir, "out"); process.env.WORKSTAMP_API = "http://127.0.0.1:9"; });
const ws = (...a) => spawnSync(BIN, a, { cwd: dir, env: process.env, encoding: "utf8" });
const hook = (p) => spawnSync("sh", [HOOK, "claude-code"], { input: JSON.stringify(p), env: process.env });

function session(id, cwd, files) {
  hook({ session_id: id, cwd, hook_event_name: "SessionStart" });
  for (const f of files) hook({ session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: f } });
  hook({ session_id: id, cwd, hook_event_name: "SessionEnd" });
}

test("a client's sessions become a timesheet, report and invoice that verify, and tampering is caught", () => {
  recordSession({ id: "one", cwd: "/work/northwind/app", start: "2026-11-03T09:00", minutes: 90, files: ["src/pay.ts"] });
  recordSession({ id: "two", cwd: "/work/northwind/api", start: "2026-11-04T13:00", minutes: 45, files: ["export.py"] });
  recordSession({ id: "three", cwd: "/work/other", start: "2026-11-04T15:00", minutes: 30, files: ["x.ts"] });
  assert.match(ws("client", "add", "northwind", "/work/northwind", "--rate", "110").stdout, /northwind  \/work\/northwind  110\/h/);
  ws("setup", "--from", "Lena Ortiz Software");

  const log = ws("log", "--client", "northwind").stdout;
  assert.match(log, /2 sessions/);
  assert.doesNotMatch(log, /other/);
  const id = log.match(/(s_[0-9a-f]{6})/)[1];
  assert.match(ws("summary", id, "Fixed", "duplicate", "charges").stdout, /summary saved/);

  const made = ws("make", "northwind", "all", "--period", "2026-11-04");
  assert.equal(made.status, 0, made.stderr);
  const files = made.stdout.trim().split("\n").filter((l) => l.startsWith("/"));
  assert.ok(files.some((f) => /timesheet-northwind-.*\.xlsx$/.test(f)));
  assert.ok(files.some((f) => /report-northwind-.*\.pdf$/.test(f)));
  const json = files.find((f) => /invoice-.*\.json$/.test(f));
  assert.ok(files.some((f) => /invoice-.*\.pdf$/.test(f)));
  assert.match(made.stdout, /Not stamped/);
  const report = spawnSync("pdftotext", ["-layout", files.find((f) => f.endsWith(".pdf") && f.includes("report")), "-"], { encoding: "utf8" }).stdout;
  assert.match(report, /Fixed duplicate charges/);

  // Making it again keeps the invoice number.
  assert.match(ws("make", "northwind", "invoice", "--period", "2026-11-04").stdout, new RegExp(json.split("/").pop()));

  const ok = ws("verify", json);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /2 records match/);

  // Later events in the same session do not invalidate an earlier invoice.
  hook({ session_id: "one", cwd: "/work/northwind/app", hook_event_name: "Stop" });
  assert.equal(ws("verify", json).status, 0);

  // Dropping a session from the invoice breaks the root.
  const inv = JSON.parse(readFileSync(json, "utf8"));
  writeFileSync(join(dir, "cut.json"), JSON.stringify({ ...inv, sessions: inv.sessions.slice(1) }));
  assert.match(ws("verify", "cut.json").stdout, /root|doesn't match/);

  // Editing a stored record is caught.
  const path = spawnSync("sh", ["-c", `ls ${process.env.WORKSTAMP_HOME}/records/*/claude-code-one.jsonl`], { encoding: "utf8" }).stdout.trim();
  writeFileSync(path, readFileSync(path, "utf8").replace("src/pay.ts", "src/other.ts"));
  const bad = ws("verify", json);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /✗/);
  assert.equal(ws("verify").status, 1);
});

test("an empty install explains what to do", () => {
  assert.match(ws("log").stdout, /No sessions recorded yet/);
  assert.match(ws("client", "list").stdout, /No clients yet/);
  assert.equal(ws("nonsense").status, 1);
});
