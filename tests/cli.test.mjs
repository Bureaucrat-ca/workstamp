import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { beforeEach, test } from "node:test";
import { recordSession } from "./sample.mjs";
import { hook as record, workstub } from "./recorders.mjs";
import { sessions } from "../lib/sessions.mjs";

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "ws-cli-")); process.env.WORKSTUB_HOME = join(dir, "home"); process.env.WORKSTUB_OUT = join(dir, "out"); process.env.WORKSTUB_API = "http://127.0.0.1:9"; });
const ws = (...a) => workstub(a, { cwd: dir });
const hook = (p) => record("claude-code", p);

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
  const files = made.stdout.trim().split("\n").filter((l) => isAbsolute(l.trim())).map((l) => l.trim());
  assert.ok(files.some((f) => /timesheet-northwind-.*\.xlsx$/.test(f)));
  assert.ok(files.some((f) => /report-northwind-.*\.pdf$/.test(f)));
  const json = files.find((f) => /invoice-.*\.json$/.test(f));
  assert.ok(files.some((f) => /invoice-.*\.pdf$/.test(f)));
  const report = spawnSync("pdftotext", ["-layout", files.find((f) => f.endsWith(".pdf") && f.includes("report")), "-"], { encoding: "utf8" }).stdout;
  assert.match(report, /Fixed duplicate charges/);

  // Making it again keeps the invoice number.
  assert.match(ws("make", "northwind", "invoice", "--period", "2026-11-04").stdout, new RegExp(basename(json)));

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
  const { path } = sessions().find((s) => s.id === "claude-code-one");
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

test("a new session is asked who it is for only when Workstub can't tell; answers are learned per place", () => {
  const ask = start("a", "/work/acme");
  assert.equal(ask.hookEventName, "SessionStart");
  assert.match(ask.additionalContext, /which client/);
  assert.match(ask.additionalContext, /bin[\\/]workstub(\.ps1)?" assign claude-code-a "<client name>"/);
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
  assert.ok(!readFileSync(join(process.env.WORKSTUB_HOME, "places.tsv"), "utf8").includes("/work"), "the cache keeps hashes, not folders");
});

test("clients set up with folders by older versions keep their history", () => {
  recordSession({ id: "old1", cwd: "/work/northwind/app", start: "2026-11-03T09:00", minutes: 30 });
  recordSession({ id: "old2", cwd: "/work/northwind/api", start: "2026-11-04T09:00", minutes: 30 });
  recordSession({ id: "mine", cwd: "/work/personal", start: "2026-11-04T11:00", minutes: 30 });
  recordSession({ id: "acme", cwd: "/work/acme", start: "2026-11-05T11:00", minutes: 30 });
  const home = process.env.WORKSTUB_HOME;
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
  // (On Windows the folder given is resolved to C:\work\acme; real sessions there record it so.)
  const acme = resolve(dir, "/work/acme"); // the CLI runs in dir, which may be on another drive
  if (acme !== "/work/acme") recordSession({ id: "acme2", cwd: acme, start: "2026-11-05T13:00", minutes: 30 });
  assert.match(ws("client", "add", "acme", "/work/acme").stdout, new RegExp(`1 session in ${acme.replace(/\\/g, "\\\\")} now for acme`));
  assert.match(ws("log", "--client", "acme").stdout, /1 sessions/);
  assert.ok(existsSync(join(home, "places.tsv")));
});

test("everything the app and API can do has a command, with --json for agents, on this computer's book", () => {
  recordSession({ id: "one", cwd: "/work/acme/app", start: "2026-11-03T09:00", minutes: 90, files: ["src/pay.ts"] });
  const json = (...a) => { const r = ws(...a, "--json"); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  const failing = (re, ...a) => { const r = ws(...a); assert.equal(r.status, 1, r.stdout); assert.match(r.stderr, re); };

  // Your business: setup takes every setting.
  const me = json("setup", "--name", "Lena Ortiz", "--email", "lena@example.com", "--address", "1 Main St\nOttawa", "--phone", "555-0100", "--tax-id", "GST/HST:123456789 RT0001", "--tax", "GST:5", "--tax", "QST:9.975:1234567890", "--due-days", "30", "--notes", "Thank you", "--locale", "fr-CA", "--currency", "cad");
  assert.deepEqual([me.name, me.email, me.currency, me.paymentTermsDays, me.locale], ["Lena Ortiz", "lena@example.com", "CAD", 30, "fr-CA"]);
  assert.deepEqual(me.taxes, [{ name: "GST", rate: 5 }, { name: "QST", rate: 9.975, number: "1234567890" }]);
  assert.deepEqual(me.taxIds, [{ name: "GST/HST", number: "123456789 RT0001" }]);
  assert.equal(json("setup", "--notes", "").notes, undefined, '"" clears');
  assert.match(ws("setup").stdout, /Lena Ortiz · CAD · invoices due in 30 days/);
  failing(/tax rate/, "setup", "--tax", "GST:lots");
  failing(/locale/, "setup", "--locale", "klingon");

  // Clients: add with every detail, change, remove.
  const acme = json("client", "add", "Acme", "--rate", "100", "--address", "9 Bay St", "--tax-id", "EU123", "--tax", "HST:13", "--invoice", "week");
  assert.deepEqual([acme.rate, acme.address, acme.taxId, acme.taxes, acme.schedule.invoice], [100, "9 Bay St", "EU123", [{ name: "HST", rate: 13 }], "week"]);
  assert.equal(json("client", "Acme", "--report", "week").schedule.invoice, "week", "a schedule change keeps the rest");
  ws("client", "add", "Northwind");
  assert.deepEqual(json("client").clients.map((c) => c.name), ["Acme", "Northwind"]);
  assert.match(ws("assign", "claude-code-one", "Acme").stdout, /: Acme$/m);

  // Entries: listed with what to call them; changed by session (or key); work added by hand.
  const listed = json("entries", "--from", "2026-11-01", "--to", "2026-11-30").entries;
  assert.deepEqual(listed.map((e) => [e.date, e.client, e.hours, e.kind]), [["2026-11-03", "Acme", 1.5, "recorded"]]);
  const id = ws("log").stdout.match(/(s_[0-9a-f]{6})/)[1];
  assert.match(ws("entries", "--from", "2026-11-01", "--to", "2026-11-30").stdout, new RegExp(`${id}\\s+2026-11-03\\s+Acme\\s+1\\.50`));
  const edited = json("edit", id, "--hours", "2", "--description", "Fixed checkout");
  assert.deepEqual([edited.hours, edited.recorded, edited.description, edited.edited], [2, 1.5, "Fixed checkout", ["description", "hours"]]);
  assert.equal(json("edit", listed[0].key, "--not-billable").billable, false, "the full key works too");
  assert.equal(json("edit", `${id}|2026-11-03`, "--billable").billable, true);
  assert.equal(json("edit", id, "--hours", "reset").hours, 1.5);
  assert.equal(json("edit", id, "--client", "Northwind").client, "Northwind", "the whole session moves");
  assert.equal(json("entries", "--from", "2026-11-01", "--to", "2026-11-30", "--client", "Northwind").entries.length, 1);
  assert.equal(json("edit", id, "--none").client, false);
  assert.equal(json("edit", id, "--clear").client, null);
  failing(/no such client/, "edit", id, "--client", "Nobody");
  failing(/2026-11-04/, "edit", id, "--date", "2026-11-04", "--hours", "1");

  const added = json("add", "--client", "Acme", "--date", "2026-11-04", "--hours", "2", "--description", "Call with Acme");
  assert.match(added.key, /^m_/);
  assert.equal(json("edit", added.key, "--hours", "2.5").hours, 2.5);
  assert.match(ws("add", "--client", "Acme", "--hours", "1", "--description", "today").stdout, /^Added m_\w+: \d{4}-\d\d-\d\d, 1\.00 h, Acme: today$/m);
  failing(/hours/, "add", "--client", "Acme", "--date", "2026-11-04", "--hours", "30");
  assert.equal(json("remove", added.key).deleted, added.key);
  failing(/billable/, "remove", id);

  assert.equal(json("client", "remove", "Northwind").deleted, "Northwind");
  assert.deepEqual(json("client").clients.map((c) => c.name), ["Acme"]);
  failing(/no such client/, "client", "remove", "Northwind");

  // Sessions, hours and documents as JSON too; what make makes is listed with what the app made.
  const sessionsJson = json("log").sessions;
  assert.deepEqual(sessionsJson.map((x) => [x.session, x.client, x.active, x.intact]), [[id, null, 1.5, true]]);
  json("edit", id, "--client", "Acme");
  const hoursJson = json("hours", "Acme", "--period", "2026-11-03");
  assert.deepEqual([hoursJson.from, hoursJson.to, hoursJson.billable, hoursJson.amount], ["2026-11-02", "2026-11-08", 1.5, 150], "Acme's invoices are weekly");
  assert.deepEqual(json("documents").documents, []);
  const made = json("make", "Acme", "all", "--period", "2026-11-03").made;
  assert.equal(made.length, 3);
  assert.ok(made.every((m) => m.files.every((f) => existsSync(f))));
  const docs = json("documents").documents;
  assert.deepEqual(docs.map((d) => d.files.find((f) => !f.endsWith(".json")).split("-")[0]).sort(), ["invoice", "report", "timesheet"]);
  assert.deepEqual(docs.map((d) => [d.from, d.to]).sort(), [["2026-11-02", "2026-11-08"], ["2026-11-02", "2026-11-08"], ["2026-11-02", "2026-11-08"]], "each document's own schedule: all weekly");
  assert.equal(json("make", "Acme", "invoice", "--period", "2026-11-03").made[0].document.number, docs.find((d) => d.number).number, "made again, same number");
  failing(/needs Workstub Professional/, "make", "Acme", "invoice", "--send", "me");
  failing(/--send is me or client/, "make", "Acme", "invoice", "--send", "boss");
  const help = ws("help").stdout;
  for (const c of ["entries", "edit <", "add --date", "remove <", "documents", "client remove", "--send me|client"]) assert.ok(help.includes(c), c);
});

test("Windows: a folder is the same folder in any case or slashes, and as Git Bash writes it", async () => {
  const { sameFolder } = await import("../lib/sessions.mjs");
  for (const p of ["C:\\Work\\Acme", "c:/work/acme/", "/c/work/acme", "/cygdrive/c/Work/Acme"]) assert.ok(sameFolder("C:\\Work\\Acme", p, true), p);
  assert.ok(!sameFolder("C:\\Work\\Acme", "C:\\Work\\Acme2", true));
  assert.ok(!sameFolder("/work/Acme", "/work/acme", false), "case matters elsewhere");
  // summary latest --cwd finds the session from the folder the agent recorded.
  const cwd = process.platform === "win32" ? "C:\\Users\\Zoë\\acme" : "/home/zoë/acme";
  hook({ session_id: "w1", cwd, hook_event_name: "SessionStart" });
  hook({ session_id: "w2", cwd: cwd + "2", hook_event_name: "SessionStart" });
  assert.match(ws("summary", "latest", "--cwd", process.platform === "win32" ? "/c/users/zoë/acme" : cwd, "Did", "it").stdout, /summary saved/);
  assert.match(ws("log").stdout, /Did it/);
});

test("folders kept by older versions, with Windows backslashes, still move their sessions", () => {
  recordSession({ id: "wa", cwd: "C:\\work\\northwind\\app", start: "2026-11-03T09:00", minutes: 30 });
  recordSession({ id: "wb", cwd: "C:\\work\\northwind2", start: "2026-11-03T11:00", minutes: 30 });
  mkdirSync(process.env.WORKSTUB_HOME, { recursive: true });
  writeFileSync(join(process.env.WORKSTUB_HOME, "clients.json"), JSON.stringify({ northwind: { paths: ["C:\\work\\northwind"], rate: 110, opened: "2026-11-01T00:00:00.000Z" } }));
  const log = ws("log").stdout;
  assert.match(log, /northwind/);
  assert.match(ws("log", "--client", "none").stdout, /1 session/);
});
