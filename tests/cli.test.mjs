import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
  assert.match(ws("client", "add", "northwind", "--rate", "110").stdout, /northwind  110\/h/);
  assert.match(ws("log").stdout, /unassigned/);
  for (const id of ["one", "two"]) assert.match(ws("assign", `claude-code-${id}`, "northwind").stdout, /: northwind$/m);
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

// What the agent is told when a session starts (Claude Code and Codex both read this JSON).
const start = (id, cwd, source = "startup") => {
  const out = hook({ session_id: id, cwd, hook_event_name: "SessionStart", source }).stdout.toString();
  return out ? JSON.parse(out).hookSpecificOutput : null;
};

test("a new session is asked who it is for only when Workstamp can't tell; answers are learned per place", () => {
  const ask = start("a", "/work/acme");
  assert.equal(ask.hookEventName, "SessionStart");
  assert.match(ask.additionalContext, /which client/);
  assert.match(ask.additionalContext, /bin\/workstamp" assign claude-code-a "<client name>"/);
  assert.match(ask.additionalContext, /assign claude-code-a --none/);
  assert.match(ws("assign", "claude-code-a", "Acme").stdout, /Added client Acme\.[\s\S]*: Acme$/m);

  // The same folder again: Acme, automatically, and nothing to ask.
  assert.equal(start("b", "/work/acme"), null);
  assert.match(ws("log").stdout, /Acme \(auto\)/);

  // Another folder: asked, with the clients to choose from. Not client work is remembered there too.
  assert.match(start("c", "/work/home").additionalContext, /"Acme", a new client/);
  assert.match(ws("assign", "claude-code-c", "--none").stdout, /: not client$/m);
  assert.equal(start("d", "/work/home"), null);
  assert.match(ws("log", "--client", "none").stdout, /No sessions|0 sessions/);
  assert.match(ws("log").stdout, /not client \(auto\)/);

  // Two clients chosen in one folder: new sessions there are asked again; a session already
  // chosen for, or one only compacted, isn't.
  assert.match(ws("assign", "claude-code-b", "Beta").stdout, /: Beta$/m);
  assert.ok(start("e", "/work/acme"));
  assert.equal(start("b", "/work/acme", "resume"), null);
  assert.equal(start("e", "/work/acme", "compact"), null);
  assert.match(ws("log", "--client", "none").stdout, /1 sessions/);
  assert.match(ws("assign", "claude-code-b", "--clear").stdout, /: Acme \(auto\)$/m);
  assert.equal(start("f", "/work/acme"), null);
  assert.ok(!readFileSync(join(process.env.WORKSTAMP_HOME, "places.tsv"), "utf8").includes("/work"), "the cache keeps hashes, not folders");
});

test("clients set up with folders by older versions keep their history", () => {
  recordSession({ id: "old1", cwd: "/work/northwind/app", start: "2026-11-03T09:00", minutes: 30 });
  recordSession({ id: "old2", cwd: "/work/northwind/api", start: "2026-11-04T09:00", minutes: 30 });
  recordSession({ id: "mine", cwd: "/work/personal", start: "2026-11-04T11:00", minutes: 30 });
  recordSession({ id: "acme", cwd: "/work/acme", start: "2026-11-05T11:00", minutes: 30 });
  const home = process.env.WORKSTAMP_HOME;
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "clients.json"), JSON.stringify({ northwind: { paths: ["/work/northwind"], rate: 110, opened: "2026-11-01T00:00:00.000Z" } }));

  const log = ws("log", "--client", "northwind").stdout;
  assert.match(log, /2 sessions/);
  assert.doesNotMatch(log, /auto/, "they are your choices");
  assert.ok(!("paths" in JSON.parse(readFileSync(join(home, "clients.json"), "utf8")).northwind), "folders are gone");
  assert.equal(JSON.parse(readFileSync(join(home, "clients.json"), "utf8")).northwind.rate, 110);
  assert.equal(Object.keys(JSON.parse(readFileSync(join(home, "assignments.json"), "utf8"))).length, 2);
  assert.match(ws("log", "--client", "none").stdout, /2 sessions/);
  assert.equal(start("next", "/work/northwind/app"), null, "learned from the history");

  // The old folder argument still works, once, the same way.
  assert.match(ws("client", "add", "acme", "/work/acme").stdout, /1 session in \/work\/acme now for acme/);
  assert.match(ws("log", "--client", "acme").stdout, /1 sessions/);
  assert.ok(existsSync(join(home, "places.tsv")));
});
