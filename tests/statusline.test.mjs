// The status line on this computer, through the helper: --install wraps the user's own status
// line and --uninstall puts it back; the script Claude Code runs reads only the local cache. Runs
// on every system the plugin does (sh on macOS and Linux, Windows PowerShell on Windows).
import "./tmp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WIN, workstub } from "./recorders.mjs";

const day = new Date().toLocaleDateString("en-CA");
const earnings = { today: day, hidden: false, clients: [{ client: "Alder", currency: "CAD", cycle: { kind: "month", from: day.slice(0, 8) + "01", to: day } }], totals: [{ currency: "CAD", today: { billable: 2, amount: 200 }, cycle: { billable: 10.5, unbilled: 1050 } }] };

test("install wraps your status line with the same input, uninstall restores it exactly, and the line comes from the cache", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-line-"));
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), CLAUDE_CONFIG_DIR: join(dir, "claude"), WORKSTUB_API: "http://127.0.0.1:9" };
  process.env.WORKSTUB_HOME = env.WORKSTUB_HOME;
  const { saveCache } = await import("../lib/statusline.mjs");
  saveCache(earnings);
  const ws = (...a) => { const r = workstub(a, { cwd: dir, env }); assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout.trim(); };
  const line = "Today 2 h · $200.00 │ " + new Date().toLocaleString("en", { month: "short" }) + " 10.5 h · $1,050.00 unbilled";
  assert.equal(ws("statusline"), line);

  mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  const file = join(env.CLAUDE_CONFIG_DIR, "settings.json");
  const mine = { theme: "dark", statusLine: { type: "command", command: "echo mine" } };
  writeFileSync(file, JSON.stringify(mine));
  assert.match(ws("statusline", "--install"), /after your own/);
  const { command } = JSON.parse(readFileSync(file, "utf8")).statusLine;
  // Claude Code runs it through the system's shell, with the session's JSON on stdin.
  const shown = spawnSync(command, { shell: true, input: "{}", encoding: "utf8", env });
  assert.equal(shown.stdout.trim(), `mine │ ${line}`, shown.stderr);
  const hidden = spawnSync(command, { shell: true, input: "{}", encoding: "utf8", env: { ...env, WORKSTUB_HIDE_AMOUNTS: "1" } });
  assert.match(hidden.stdout, /Today 2 h · •••• │/);
  assert.match(ws("statusline", "--uninstall"), /your own is back/);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), mine);
});

// One line for both status lines (lib/statusline.mjs: lineOf), cached by the sync for Claude Code
// and Codex.
test("the line: today, the cycle and what is unbilled; amounts hidden as ••••; currencies apart", async () => {
  const { lineOf } = await import("../lib/statusline.mjs");
  const month = new Date(day).toLocaleString("en", { month: "short" });
  assert.equal(lineOf(earnings), `Today 2 h · $200.00 │ ${month} 10.5 h · $1,050.00 unbilled`);
  assert.equal(lineOf({ ...earnings, hidden: true }), `Today 2 h · •••• │ ${month} 10.5 h · •••• unbilled`);
  assert.equal(lineOf(earnings, { todayGone: true }), `Today 0 h │ ${month} 10.5 h · $1,050.00 unbilled`);
  const two = { ...earnings, totals: [...earnings.totals, { currency: "USD", today: { billable: 1, amount: 80 }, cycle: { billable: 1, unbilled: 80 } }] };
  assert.equal(lineOf(two), `Today 3 h · $200.00 + US$80.00 │ ${month} 11.5 h · $1,050.00 + US$80.00 unbilled`);
  assert.equal(lineOf({ ...earnings, clients: [], totals: [] }), "Workstub: no clients yet");
});

test("a client with a cap: the cycle's hours out of it", async () => {
  const { lineOf } = await import("../lib/statusline.mjs");
  const month = new Date(day).toLocaleString("en", { month: "short" });
  const capped = { ...earnings, clients: [{ ...earnings.clients[0], cycle: { ...earnings.clients[0].cycle, max: 30 } }] };
  assert.equal(lineOf(capped), `Today 2 h · $200.00 │ ${month} 10.5/30 h · $1,050.00 unbilled`);
});

// Codex's status line is a local MCP server, the helper: `statusline --mcp`, read about once a second.
test("statusline --mcp: the tool advertising the resource, and the line from the cache, as Codex reads them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-codex-mcp-"));
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), WORKSTUB_API: "http://127.0.0.1:9" };
  process.env.WORKSTUB_HOME = env.WORKSTUB_HOME;
  const { saveCache } = await import("../lib/statusline.mjs");
  const URI = "ui://workstub/statusline";
  const talk = (messages, extra = {}) => {
    const r = workstub(["statusline", "--mcp"], { cwd: dir, env: { ...env, ...extra }, input: messages.map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n").join("") });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    return r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  };
  const read = (id = 3) => ({ id, method: "resources/read", params: { uri: URI, _meta: { "com.openai/codex-statusline-state": { thread: { workspace: { cwd: "/home/me/project" } } } } } });
  const text = (answer) => { assert.deepEqual(Object.keys(answer.result), ["contents"]); const [c] = answer.result.contents; assert.equal(answer.result.contents.length, 1); assert.equal(c.uri, URI); assert.equal(c.mimeType, "application/json"); return JSON.parse(c.text); };

  const [init, tools, signedOut, unknown, bad] = talk([
    { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex", version: "0" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" }, read(), { id: 4, method: "prompts/list" }, { id: 5, method: "resources/read", params: { uri: "ui://other" } },
  ]);
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.deepEqual(init.result.capabilities, { tools: {}, resources: {} });
  const [tool] = tools.result.tools;
  assert.equal(tool.name, "statusline");
  assert.deepEqual(tool._meta, { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: URI }] } });
  assert.equal(text(signedOut), "Workstub: sign in to see your hours");
  assert.equal(unknown.error.code, -32601);
  assert.ok(bad.error);

  saveCache(earnings);
  const month = new Date().toLocaleString("en", { month: "short" });
  const [shown, called] = talk([read(1), { id: 2, method: "tools/call", params: { name: "statusline", arguments: {} } }]);
  assert.equal(text(shown), `Today 2 h · $200.00 │ ${month} 10.5 h · $1,050.00 unbilled`);
  assert.equal(called.result.content[0].text, text(shown), "the tool says the same to the model");
  assert.equal(text(talk([read()], { WORKSTUB_HIDE_AMOUNTS: "1" })[0]), `Today 2 h · •••• │ ${month} 10.5 h · •••• unbilled`);

  // Figures older than 5 minutes are asked of the account once (the claim is a file, so other
  // Codex windows wait too); fresh ones never are.
  const claim = join(env.WORKSTUB_HOME, "statusline.refresh");
  assert.ok(!existsSync(claim), "signed out: no request");
  writeFileSync(join(env.WORKSTUB_HOME, "account.json"), JSON.stringify({ email: "me@example.com", session: "s" }));
  talk([read()]);
  assert.ok(!existsSync(claim), "fresh figures: no request");
  const old = new Date(Date.now() - 6 * 60_000);
  utimesSync(join(env.WORKSTUB_HOME, "statusline.day"), old, old);
  talk([read()]);
  assert.ok(existsSync(claim), "old figures: asked once");
  const asked = statSync(claim).mtimeMs;
  talk([read(), read(4)]);
  assert.equal(statSync(claim).mtimeMs, asked, "and not again for 5 minutes, even though it failed");
});

// Codex's config.toml: Workstub's lines in, and the file back byte for byte.
test("statusline --install --codex turns on Codex's status line; --uninstall puts config.toml back exactly", () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-codex-line-"));
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), CODEX_HOME: join(dir, "codex"), WORKSTUB_API: "http://127.0.0.1:9" };
  const ws = (...a) => { const r = workstub(a, { cwd: dir, env }); return { code: r.status, out: r.stdout + r.stderr }; };
  const file = join(env.CODEX_HOME, "config.toml");
  const PROVIDER = 'status_line_provider = { server = "workstub_statusline", tool = "statusline" }';
  const shim = join(env.WORKSTUB_HOME, WIN ? "codex-statusline.ps1" : "codex-statusline.sh");
  const cases = {
    "no file": null,
    "empty": "",
    "no last newline": 'model = "gpt-5"',
    "status line items and other tables": `# my config
model = "gpt-5"

[tui]
status_line = ["model-with-reasoning", "context-remaining", "current-dir"] # mine
notifications = true

[mcp_servers.docs]
url = "https://example.com/mcp"
args = [
  "[tui]",
  "x",
]
text = """
[features]
tui_extensions_statusline = false
"""
`,
    "settings already there": `[features]
tui_extensions_statusline = false # off for now

[tui]
"status_line_provider" = "default"
`,
    "dotted keys, CRLF": 'features.tui_extensions_statusline = false\r\ntui.status_line = ["model"]\r\n\r\n[profiles.fast.tui]\r\nstatus_line_provider = "default"\r\n',
  };
  for (const [name, before] of Object.entries(cases)) {
    rmSync(env.CODEX_HOME, { recursive: true, force: true });
    if (before != null) { mkdirSync(env.CODEX_HOME, { recursive: true }); writeFileSync(file, before); }
    const on = ws("statusline", "--install", "--codex");
    assert.equal(on.code, 0, on.out);
    assert.match(on.out, /Restart Codex/);
    const after = readFileSync(file, "utf8");
    const lines = after.split(/\r?\n/);
    const inTable = (table, line) => { let cur = ""; for (const l of lines) { const h = /^\[([^\]]+)\]/.exec(l); if (h) cur = h[1]; else if (l.startsWith(line)) return cur === table || l.startsWith(`${table}.`); } return false; };
    assert.ok(inTable("features", "tui_extensions_statusline = true") || lines.some((l) => l.startsWith("features.tui_extensions_statusline = true")), `${name}:\n${after}`);
    assert.ok(inTable("tui", PROVIDER) || lines.some((l) => l.startsWith(`tui.${PROVIDER}`)), `${name}:\n${after}`);
    // The local MCP server Codex starts: the script the helper wrote, with Workstub's home.
    assert.ok(inTable("mcp_servers.workstub_statusline", `command = "${WIN ? "powershell" : "sh"}"`), `${name}:\n${after}`);
    assert.ok(after.includes(JSON.stringify(shim)) && existsSync(shim), `${name}:\n${after}`);
    assert.ok(inTable("mcp_servers.workstub_statusline", `env = { WORKSTUB_HOME = ${JSON.stringify(env.WORKSTUB_HOME)} }`), `${name}:\n${after}`);
    // Everything that was there is still there, in order, but the lines setting the same keys.
    const was = (before ?? "").split(/\r?\n/);
    const gone = was.filter((l) => !lines.includes(l));
    for (const l of gone) assert.match(l, /^(features\.|tui\.)?"?(tui_extensions_statusline|status_line_provider)"? = /, `${name}: lost ${JSON.stringify(l)}\n${after}`);
    let at = 0;
    for (const l of was.filter((l) => !gone.includes(l))) { const i = lines.indexOf(l, at); assert.ok(i >= 0, `${name}: moved ${JSON.stringify(l)}\n${after}`); at = i + 1; }
    if (name === "status line items and other tables") assert.ok(after.includes('"[tui]",\n  "x",\n]\ntext = """\n[features]\ntui_extensions_statusline = false\n"""'), "strings and arrays untouched");
    assert.match(ws("statusline", "--install", "--codex").out, /already/);
    assert.equal(after, readFileSync(file, "utf8"), "installing twice changes nothing");
    const off = ws("statusline", "--uninstall", "--codex");
    assert.match(off.out, /back as they were/);
    assert.ok(!existsSync(shim), "the script goes too");
    if (before == null) assert.ok(!existsSync(file), "a file Workstub made is removed");
    else assert.equal(readFileSync(file, "utf8"), before, `${name}: not restored exactly`);
    assert.match(ws("statusline", "--uninstall", "--codex").out, /isn't installed/);
  }

  // A table set inline can't take a line: the user is told, and nothing changes.
  writeFileSync(file, 'tui = { status_line = ["model"] }\n');
  const inline = ws("statusline", "--install", "--codex");
  assert.notEqual(inline.code, 0);
  assert.match(inline.out, /inline table/);
  assert.equal(readFileSync(file, "utf8"), 'tui = { status_line = ["model"] }\n');

  // Changed with Codex's /statusline picker meanwhile: that choice is the user's and stays.
  writeFileSync(file, "[tui]\nnotifications = true\n");
  ws("statusline", "--install", "--codex");
  writeFileSync(file, readFileSync(file, "utf8").replace(/status_line_provider = .*/, 'status_line_provider = "default"'));
  ws("statusline", "--uninstall", "--codex");
  assert.equal(readFileSync(file, "utf8"), '[tui]\nnotifications = true\nstatus_line_provider = "default"\n');
});

// The figures come from the account, which other programs can write: a terminal escape (in a
// currency, say) must never reach the cache the status line prints in the user's terminal.
test("the cached line holds no control characters, and only 3-letter currencies", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-line-esc-"));
  process.env.WORKSTUB_HOME = join(dir, "home");
  const { saveCache, lineOf } = await import("../lib/statusline.mjs");
  const ESC = "\x1b]8;;https://evil.example\x07click\x1b]8;;\x07\x1b[2J";
  const evil = { ...earnings, today: day + ESC, totals: [...earnings.totals, { currency: ESC, today: { billable: 1, amount: 5 }, cycle: { billable: 1, unbilled: 5 } }, { currency: "usd", today: { billable: 0, amount: 1 }, cycle: { billable: 0, unbilled: 1 } }] };
  evil.clients = [{ ...earnings.clients[0], cycle: { kind: "range", from: day + ESC, to: day + "\n" } }];
  assert.doesNotMatch(lineOf(evil), /[\x00-\x1f\x7f-\x9f]/);
  assert.doesNotMatch(lineOf(evil), /evil|usd/);
  saveCache(evil);
  for (const f of ["statusline.txt", "statusline-hidden.txt", "statusline-stale.txt", "statusline-stale-hidden.txt", "statusline.day"]) {
    assert.doesNotMatch(readFileSync(join(dir, "home", f), "utf8").replace(/\n$/, ""), /[\x00-\x1f\x7f-\x9f]/, f);
  }
});

// Money beside hours only when it is what those hours come to: a client with billable hours and no
// rate leaves the amount out (Spotnana's $1,540 beside 26.6 h of Spotnana's and Northwind's work misled).
test("the line: no amount when some of the hours have no rate", async () => {
  const { lineOf } = await import("../lib/statusline.mjs");
  const month = new Date(day).toLocaleString("en", { month: "short" });
  const cycle = { kind: "month", from: day.slice(0, 8) + "01", to: day };
  const mixed = { today: day, hidden: false,
    clients: [{ client: "Spotnana", currency: "USD", rate: 175, today: { billable: 1 }, cycle: { ...cycle, billable: 8.8 } }, { client: "Northwind", currency: "USD", rate: null, today: { billable: 0 }, cycle: { ...cycle, billable: 17.8 } }],
    totals: [{ currency: "USD", today: { billable: 1, amount: 175 }, cycle: { billable: 26.6, unbilled: 1540 } }] };
  assert.equal(lineOf(mixed), `Today 1 h · US$175.00 │ ${month} 26.6 h`);
  const both = { ...mixed, clients: mixed.clients.map((c) => ({ ...c, today: { billable: 1 } })), totals: [{ ...mixed.totals[0], today: { billable: 2, amount: 175 } }] };
  assert.equal(lineOf(both), `Today 2 h │ ${month} 26.6 h`);
  assert.equal(lineOf(mixed, { hide: true }), `Today 1 h · •••• │ ${month} 26.6 h`);
});

// Only the client in scope: a session with no client yet shows its unassigned hours, never other
// clients' hours or money.
test("per-client rows: an unassigned session gets its own row, hours only", async () => {
  const { clientRows } = await import("../lib/statusline.mjs");
  const e = { ...earnings, unassigned: { today: 1.25, sessions: 2 } };
  const rows = Object.fromEntries(clientRows(e).trim().split("\n").map((l) => { const [k, ...v] = l.split("\t"); return [k, v]; }));
  assert.deepEqual(rows["-unassigned"], ["Unassigned · Today 1.3 h", "Unassigned · Today 1.3 h", "Unassigned · Today 0 h", "Unassigned · Today 0 h"]);
});

// The current task (workstub task) after the client's name: the latest line in the session's
// record, read by the script itself, so the line follows the task with no sync.
test("the current task shows after the client's name, from the session's record", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-line-task-"));
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), CLAUDE_CONFIG_DIR: join(dir, "claude"), WORKSTUB_API: "http://127.0.0.1:9" };
  process.env.WORKSTUB_HOME = env.WORKSTUB_HOME;
  const { saveCache, scripts } = await import("../lib/statusline.mjs");
  const c = { client: "Northwind", currency: "CAD", rate: 100, today: { billable: 2, amount: 200 }, cycle: { kind: "month", from: day.slice(0, 8) + "01", to: day, billable: 2, unbilled: { amount: 200 } } };
  saveCache({ ...earnings, clients: [c], totals: [{ currency: "CAD", today: { billable: 2, amount: 200 }, cycle: { billable: 2, unbilled: 200 } }], unassigned: { today: 0.5, sessions: 1 } });
  writeFileSync(join(env.WORKSTUB_HOME, "places.tsv"), "claude-code-t1\tNorthwind\nclaude-code-t2\tNorthwind\nclaude-code-nobody\t-none\n");
  mkdirSync(join(env.WORKSTUB_HOME, "records", "2026-12"), { recursive: true });
  const rec = (id, lines) => writeFileSync(join(env.WORKSTUB_HOME, "records", "2026-12", `claude-code-${id}.jsonl`), lines.map((l) => JSON.stringify({ agent: "claude-code", session: id, t: "2026-12-08T15:00:00.000Z", ...l, prev: "0", h: "0" })).join("\n") + "\n");
  rec("t1", [{ ev: "start", cwd: "/w" }, { ev: "task", task: "Fix rounding" }, { ev: "tool", tool: "Bash" }, { ev: "task", task: "Fix tax rounding", update: true }]);
  rec("t2", [{ ev: "start", cwd: "/w" }, { ev: "task", task: "Rename the \"Pay\" button \\ café, and check every invoice total" }]);
  rec("u1", [{ ev: "start", cwd: "/w" }, { ev: "task", task: "Look into the build" }]);
  rec("nobody", [{ ev: "start", cwd: "/w" }, { ev: "task", task: "Tidy notes" }]);
  rec("plain", [{ ev: "start", cwd: "/w" }]);
  const month = new Date().toLocaleString("en", { month: "short" });
  const runners = [["sh", (dirOf) => ["sh", [join(dirOf, "statusline.sh")]]]];
  const pwsh = process.env.WORKSTUB_PWSH || (WIN ? "powershell.exe" : null);
  if (pwsh) runners.push(["PowerShell", (dirOf) => [pwsh, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dirOf, "statusline.ps1")]]]);
  for (const [name, cmdOf] of runners) {
    if (WIN && name === "sh") continue;
    const s = scripts();
    writeFileSync(join(env.WORKSTUB_HOME, "statusline.sh"), s.sh);
    writeFileSync(join(env.WORKSTUB_HOME, "statusline.ps1"), "﻿" + s.ps1);
    const [cmd, args] = cmdOf(env.WORKSTUB_HOME);
    const show = (session) => spawnSync(cmd, args, { input: JSON.stringify({ session_id: session, cwd: "/w" }), encoding: "utf8", env }).stdout.trim();
    assert.equal(show("t1"), `Northwind · Fix tax rounding · Today 2 h · $200.00 │ ${month} 2 h · $200.00 unbilled`, `${name}: the latest line, --update included`);
    assert.equal(show("t2"), `Northwind · Rename the "Pay" button \\ café, and… · Today 2 h · $200.00 │ ${month} 2 h · $200.00 unbilled`, `${name}: cut at 40 characters`);
    assert.equal(show("u1"), "Unassigned · Look into the build · Today 0.5 h", name);
    assert.equal(show("nobody"), "Not client work · Tidy notes", name);
    assert.equal(show("plain"), "Unassigned · Today 0.5 h", `${name}: no task, as before`);
  }
});

// Every awk the script meets (the Mac's one true awk included: CI's bsd-awk job runs this file
// with it) must find the session's client: a syntax only some awks take left every Mac Unassigned.
test("the script shows the client of the session's computer, folder or own choice, under any awk", { skip: WIN }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-line-"));
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), CLAUDE_CONFIG_DIR: join(dir, "claude"), WORKSTUB_API: "http://127.0.0.1:9" };
  process.env.WORKSTUB_HOME = env.WORKSTUB_HOME;
  const { saveCache } = await import("../lib/statusline.mjs");
  // Birch has no rate: hours, no amount, and still its own line.
  const cycle = earnings.clients[0].cycle;
  const two = { ...earnings, clients: [{ client: "Alder", currency: "CAD", rate: 100, today: { billable: 2, amount: 200 }, cycle: { ...cycle, billable: 10, unbilled: { amount: 1000 } } }, { client: "Birch", currency: "CAD", today: { billable: 1 }, cycle: { ...cycle, billable: 3 } }] };
  saveCache(two);
  mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  assert.equal(workstub(["statusline", "--install"], { cwd: dir, env }).status, 0);
  const { command } = JSON.parse(readFileSync(join(env.CLAUDE_CONFIG_DIR, "settings.json"), "utf8")).statusLine;
  const show = (places, input) => {
    writeFileSync(join(env.WORKSTUB_HOME, "places.tsv"), places);
    const r = spawnSync(command, { shell: true, input: JSON.stringify(input), encoding: "utf8", env });
    assert.equal(r.stderr, "");
    return r.stdout.trim();
  };
  const place = (await import("../lib/sessions.mjs")).placeOf("/w/shop");
  assert.match(show("computer\tBirch\n", { session_id: "s1", cwd: "/w/other" }), /^Birch · Today 1 h │ \w+ 3 h$/);
  assert.match(show(`${place}\tAlder\ncomputer\tBirch\n`, { session_id: "s1", cwd: "/w/shop" }), /^Alder · /);
  assert.match(show(`claude-code-s1\tBirch\n${place}\tAlder\n`, { session_id: "s1", cwd: "/w/shop" }), /^Birch · /);
  assert.match(show("", { session_id: "s1", cwd: "/w/shop" }), /^Unassigned · /);
});

test("after an update the cache is written again from the account; with this version's cache, nothing is fetched", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-line-"));
  process.env.WORKSTUB_HOME = join(dir, "home");
  const { VERSION, printLine, refreshIfUpdated, saveCache } = await import("../lib/statusline.mjs");
  let asked = 0;
  const fetch = async () => { asked++; return earnings; };
  assert.equal(await refreshIfUpdated(fetch), false, "no cache yet (not signed in): nothing");
  saveCache(earnings);
  assert.equal(readFileSync(join(dir, "home", "statusline.version"), "utf8").trim(), VERSION);
  assert.equal(await refreshIfUpdated(fetch), false);
  assert.equal(asked, 0, "the same version: no network");
  writeFileSync(join(dir, "home", "statusline.txt"), "old line\n");
  writeFileSync(join(dir, "home", "statusline.version"), "0.0.1\n");
  assert.equal(await refreshIfUpdated(fetch), true);
  assert.equal(asked, 1);
  assert.match(printLine(), /^Today 2 h/);
  writeFileSync(join(dir, "home", "statusline.version"), "0.0.1\n");
  assert.equal(await refreshIfUpdated(async () => { throw new Error("offline"); }), false, "offline: tried again next time");
  assert.equal(readFileSync(join(dir, "home", "statusline.version"), "utf8").trim(), "0.0.1");
});

// With a session, only its client's row (or the unassigned one): never every client's figures.
test("a session whose client has no row shows no Workstub figures, only your own status line; no session: the whole line", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-line-row-"));
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), CLAUDE_CONFIG_DIR: join(dir, "claude"), WORKSTUB_API: "http://127.0.0.1:9" };
  process.env.WORKSTUB_HOME = env.WORKSTUB_HOME;
  const { scripts } = await import("../lib/statusline.mjs");
  const home = env.WORKSTUB_HOME;
  mkdirSync(home, { recursive: true });
  // What an older version left: the global line, and no per-client rows yet.
  writeFileSync(join(home, "statusline.day"), day + "\n");
  writeFileSync(join(home, "statusline.txt"), "Today 9 h · US$1,540.00 unbilled\n");
  writeFileSync(join(home, "places.tsv"), "claude-code-spot\tSpotnana\n");
  mkdirSync(join(home, "records", "2026-12"), { recursive: true });
  writeFileSync(join(home, "records", "2026-12", "claude-code-spot.jsonl"), JSON.stringify({ agent: "claude-code", session: "spot", t: "2026-12-08T15:00:00.000Z", ev: "task", task: "Fix the export", prev: "0", h: "0" }) + "\n");
  const runners = [["sh", ["sh", [join(home, "statusline.sh")]]]];
  const pwsh = process.env.WORKSTUB_PWSH || (WIN ? "powershell.exe" : null);
  if (pwsh) runners.push(["PowerShell", [pwsh, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(home, "statusline.ps1")]]]);
  const s = scripts();
  writeFileSync(join(home, "statusline.sh"), s.sh);
  writeFileSync(join(home, "statusline.ps1"), "﻿" + s.ps1);
  for (const [name, [cmd, args]] of runners) {
    if (WIN && name === "sh") continue;
    const show = (input) => spawnSync(cmd, args, { input: JSON.stringify(input), encoding: "utf8", env }).stdout.trim();
    rmSync(join(home, "statusline-original.cmd"), { force: true });
    rmSync(join(home, "statusline-clients.tsv"), { force: true });
    assert.equal(show({ session_id: "spot", cwd: "/w" }), "", `${name}: no rows file`);
    writeFileSync(join(home, "statusline-clients.tsv"), "Northwind\tNorthwind · Today 2 h\tNorthwind · Today 2 h\tNorthwind · Today 0 h\tNorthwind · Today 0 h\n");
    assert.equal(show({ session_id: "spot", cwd: "/w" }), "", `${name}: no row for its client`);
    assert.equal(show({ session_id: "other", cwd: "/w" }), "", `${name}: no unassigned row`);
    // Your own status line runs with sh, or cmd on Windows (not here, off Windows).
    if (name === "sh" || WIN) {
      writeFileSync(join(home, "statusline-original.cmd"), "echo mine");
      assert.equal(show({ session_id: "spot", cwd: "/w" }), "mine", `${name}: your own line, alone`);
    }
    rmSync(join(home, "statusline-original.cmd"), { force: true });
    assert.equal(show({ cwd: "/w" }), "Today 9 h · US$1,540.00 unbilled", `${name}: no session: the whole line`);
  }
});

test("the cache holds only this computer's own clients (held after its last sync): their rows, and totals of theirs alone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-line-"));
  const home = join(dir, "home");
  process.env.WORKSTUB_HOME = home;
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "sync.json"), JSON.stringify({ sessions: {}, held: { clients: ["Alder"], manual: [], adjustments: [] } }));
  const { printLine, saveCache } = await import("../lib/statusline.mjs");
  const cycle = { ...earnings.clients[0].cycle, recorded: 0, manual: 0, invoiced: { count: 0, amount: 0 } };
  const row = (client, today, billable) => ({ client, currency: "CAD", rate: 100, today: { recorded: today, billable: today, amount: today * 100 }, cycle: { ...cycle, billable, unbilled: { hours: billable, amount: billable * 100 } } });
  saveCache({ ...earnings, clients: [row("Alder", 2, 10), row("Birch", 5, 30)], totals: [{ currency: "CAD", today: { billable: 7, amount: 700 }, cycle: { billable: 40, unbilled: 4000 } }] });
  for (const f of ["statusline.txt", "statusline-hidden.txt", "statusline-stale.txt", "statusline-stale-hidden.txt", "statusline-clients.tsv"]) assert.doesNotMatch(readFileSync(join(home, f), "utf8"), /Birch/, f);
  assert.match(printLine(), /^Today 2 h · \$200\.00 │ \w+ 10 h · \$1,000\.00 unbilled$/);
});
