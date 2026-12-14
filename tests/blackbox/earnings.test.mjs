// Earnings, as a user sees them: on the account (/v1/earnings, which the MCP tool and the app
// use), and in Claude Code's status line, which the helper prints from what the last sync kept.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, signIn, startPlan, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const HOUR = 3600e3;
const ok = async (r) => { const x = await r; assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body; };
const today = () => new Date().toLocaleDateString("en-CA");

// Two hours today for Alderbrook (CAD 100/h), one for Birch (USD 80/h, weekly invoices), and 45
// minutes nobody chose a client for yet; signed in to a free account.
async function freelancer(email) {
  const u = user(server);
  const now = Date.now();
  const start = Math.max(new Date().setHours(0, 5, 0, 0), now - 5 * HOUR);
  u.record({ id: "a1", cwd: u.work("alder"), start, minutes: 120, files: ["a.ts"] });
  u.record({ id: "b1", cwd: u.work("birch"), start: start + 130 * 60e3, minutes: 60, files: ["b.ts"] });
  u.record({ id: "u1", cwd: u.work("other"), start: start + 200 * 60e3, minutes: 45, files: ["c.ts"] });
  assert.equal(u.ws("assign", "claude-code-a1", "Alderbrook").code, 0);
  assert.equal(u.ws("assign", "claude-code-b1", "Birch").code, 0);
  await signIn(server, u, email);
  const api = accountApi(server, u);
  await ok(api("PUT", "/v1/clients/Alderbrook", { rate: 100 }));
  await ok(api("PUT", "/v1/clients/Birch", { rate: 80, currency: "USD", cycle: "week" }));
  await ok(api("PATCH", "/v1/settings", { name: "Maya Lindqvist" }));
  assert.equal(u.ws("sync").code, 0);
  return { u, api };
}

test("a free account's earnings: per client and currency, recorded vs billable vs unbilled; edits and work added by hand show at once", async () => {
  const { api } = await freelancer("earn1@example.com");
  let e = await ok(api("GET", "/v1/earnings"));
  assert.equal(e.today, today());
  assert.deepEqual(e.clients.map((c) => [c.client, c.currency, c.today.billable, c.today.amount]), [["Alderbrook", "CAD", 2, 200], ["Birch", "USD", 1, 80]]);
  assert.equal(e.clients[0].cycle.kind, "month");
  assert.equal(e.clients[1].cycle.kind, "week");
  assert.deepEqual(e.clients[0].cycle.unbilled, { hours: 2, amount: 200 });
  assert.deepEqual(e.totals.map((t) => t.currency).sort(), ["CAD", "USD"]);
  assert.equal(e.unassigned.today, 0.75);

  const a1 = (await ok(api("GET", `/v1/entries?from=${today()}&to=${today()}&client=Alderbrook`))).entries[0];
  await ok(api("PATCH", `/v1/entries/${encodeURIComponent(a1.key)}`, { hours: 1.5 }));
  await ok(api("POST", "/v1/entries", { client: "Alderbrook", date: today(), hours: 1, description: "Call" }));
  e = await ok(api("GET", "/v1/earnings?client=Alderbrook"));
  assert.equal(e.clients.length, 1);
  assert.deepEqual([e.clients[0].today.billable, e.clients[0].today.amount], [2.5, 250]);
  assert.equal((await api("GET", "/v1/earnings?client=Nobody")).status, 404);

  // Hidden amounts (?hide=1, or the hideAmounts setting): no money in the answer.
  const hidden = await ok(api("GET", "/v1/earnings?hide=1"));
  assert.equal(hidden.hidden, true);
  assert.ok(hidden.clients.every((c) => c.today.amount === null && c.cycle.unbilled.amount === null));
  await ok(api("PATCH", "/v1/settings", { hideAmounts: true }));
  assert.equal((await ok(api("GET", "/v1/earnings"))).clients[0].today.amount, null);
  assert.match((await api("PATCH", "/v1/settings", { hideAmounts: "maybe" })).body.error, /hideAmounts must be true or false/);
});

test("the status line: today and this cycle from the last sync, never the network; hidden amounts as ••••", async () => {
  const { u, api } = await freelancer("earn2@example.com");
  const line = (env = {}) => { const r = u.run({ env: { WORKSTUB_API: "http://127.0.0.1:9", ...env } }, "statusline"); assert.equal(r.code, 0, r.out); return r.out.trim(); };
  assert.equal(line(), "Today 3 h · $200.00 + US$80.00 │ Cycle 3 h · $200.00 + US$80.00 unbilled");
  assert.equal(line({ WORKSTUB_HIDE_AMOUNTS: "1" }), "Today 3 h · •••• + •••• │ Cycle 3 h · •••• + •••• unbilled");
  await ok(api("PATCH", "/v1/settings", { hideAmounts: true }));
  assert.equal(u.ws("sync").code, 0);
  assert.doesNotMatch(line(), /\$/, "the account's setting hides them too");
  // A cache from another day shows today at 0 until the next sync.
  writeFileSync(join(u.env.WORKSTUB_HOME, "statusline.day"), "2020-01-01\n");
  assert.match(line(), /^Today 0 h │ Cycle 3 h/);
  // Not signed in yet, on a new computer: it says so.
  assert.match(user(server).ws("statusline").out, /sign in to see your hours/);
});

test("statusline --install adds it to Claude Code after your own status line, with the same input; --uninstall puts yours back exactly", async () => {
  const { u } = await freelancer("earn3@example.com");
  const config = join(u.dir, "claude");
  mkdirSync(config, { recursive: true });
  const settingsFile = join(config, "settings.json");
  const mine = { model: "opus", statusLine: { type: "command", command: "jq -r '\"[\" + .model.display_name + \"]\"'", padding: 1 } };
  const original = JSON.stringify(mine, null, 4);
  writeFileSync(settingsFile, original);
  const env = { CLAUDE_CONFIG_DIR: config };

  const r = u.run({ env }, "statusline", "--install");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /after your own/);
  assert.equal(readFileSync(settingsFile + ".before-workstub", "utf8"), original, "backed up first");
  const s = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.equal(s.model, "opus", "the other settings are kept");
  assert.equal(s.statusLine.type, "command");
  assert.equal(s.statusLine.padding, 1);
  assert.match(u.run({ env }, "statusline", "--install").out, /already/);

  // What Claude Code runs: your line first, from the same JSON input, then Workstub's. No network.
  // In the same zone as the rest of the test, so "Today" is the same day.
  const run = (cmd, input) => spawnSync("sh", ["-c", cmd], { input, encoding: "utf8", env: { PATH: process.env.PATH, HOME: u.env.HOME, ...(process.env.TZ ? { TZ: process.env.TZ } : {}) } });
  const t = Date.now();
  const shown = run(s.statusLine.command, JSON.stringify({ model: { display_name: "Opus" } }));
  assert.ok(Date.now() - t < 1000, "fast");
  assert.equal(shown.stdout.trim(), "[Opus] │ Today 3 h · $200.00 + US$80.00 │ Cycle 3 h · $200.00 + US$80.00 unbilled");

  const off = u.run({ env }, "statusline", "--uninstall");
  assert.match(off.out, /your own is back/);
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), mine);
  assert.match(u.run({ env }, "statusline", "--uninstall").out, /isn't installed/);

  // With no status line before, it adds Workstub's alone; uninstalling leaves none.
  writeFileSync(settingsFile, JSON.stringify({ model: "opus" }));
  u.run({ env }, "statusline", "--install");
  assert.match(run(JSON.parse(readFileSync(settingsFile, "utf8")).statusLine.command, "{}").stdout, /^Today 3 h/);
  u.run({ env }, "statusline", "--uninstall");
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), { model: "opus" });
});

test("the status line shows only the current session's client: its hours and unbilled; not client work or unassigned, no other client's figures", async () => {
  const { u } = await freelancer("earn5@example.com");
  const config = join(u.dir, "claude");
  mkdirSync(config, { recursive: true });
  assert.equal(u.run({ env: { CLAUDE_CONFIG_DIR: config } }, "statusline", "--install").code, 0);
  const cmd = JSON.parse(readFileSync(join(config, "settings.json"), "utf8")).statusLine.command;
  const show = (input, env = {}) => spawnSync("sh", ["-c", cmd], { input: JSON.stringify(input), encoding: "utf8", env: { PATH: process.env.PATH, HOME: u.env.HOME, ...(process.env.TZ ? { TZ: process.env.TZ } : {}), ...env } }).stdout.trim();
  const all = "Today 3 h · $200.00 + US$80.00 │ Cycle 3 h · $200.00 + US$80.00 unbilled";
  // Claude Code gives the session's id and folder on stdin.
  assert.equal(show({ session_id: "a1", cwd: u.work("alder") }), "Alderbrook · Today 2 h · $200.00 │ Dec 2 h · $200.00 unbilled".replace("Dec", new Date().toLocaleString("en", { month: "short" })));
  assert.match(show({ session_id: "b1", cwd: u.work("birch") }), /^Birch · Today 1 h · US\$80\.00 │ Wk .+ 1 h · US\$80\.00 unbilled$/);
  assert.match(show({ session_id: "b1" }, { WORKSTUB_HIDE_AMOUNTS: "1" }), /^Birch · Today 1 h · •••• │ Wk .+ 1 h · •••• unbilled$/);
  assert.equal(show({ session_id: "u1", cwd: u.work("other") }), "Unassigned · Today 0.8 h", "unassigned: its own hours only");
  assert.equal(show({}), all);
  // A folder rule, then the computer's answer, decide a session with no choice of its own.
  assert.equal(u.ws("assign", "--folder", "Birch", "--cwd", u.work("other")).code, 0);
  assert.match(show({ session_id: "new", cwd: u.work("other") }), /^Birch · /);
  assert.equal(u.ws("assign", "--computer", "none").code, 0);
  assert.equal(show({ session_id: "new2", cwd: u.work("elsewhere") }), "Not client work", "not client work: no client's figures");
  assert.equal(u.ws("assign", "--computer", "several").code, 0);
  assert.equal(show({ session_id: "new2", cwd: u.work("elsewhere") }), "Unassigned · Today 0.8 h");
  // A long name is kept short.
  assert.equal(u.ws("assign", "claude-code-u1", "Northwind Studio International", "--new").code, 0);
  assert.equal(u.ws("sync").code, 0);
  assert.match(show({ session_id: "u1" }), /^Northwind Studi… · Today 0\.8 h │/);
});

test("invoices made with Professional count as invoiced, on the account and in the status line after sync", async () => {
  const { u, api } = await freelancer("earn4@example.com");
  await startPlan(server, u);
  const month = today().slice(0, 8) + "01";
  await ok(api("POST", "/v1/documents", { client: "Alderbrook", from: month, to: today(), make: ["invoice"] }));
  const on = (await ok(api("GET", "/v1/earnings?client=Alderbrook"))).clients[0].cycle;
  assert.deepEqual([on.invoiced.count, on.invoiced.amount, on.unbilled.hours], [1, 200, 0]);
  assert.equal(u.ws("sync").code, 0);
  assert.match(u.ws("statusline").out, /Cycle 3 h · US\$80\.00 unbilled/, "only Birch is still to bill");
});

test("after a plugin update, the next session start rewrites the status line an older version cached", async () => {
  const { u } = await freelancer("earn-update@example.com");
  const home = u.env.WORKSTUB_HOME;
  const config = join(u.dir, "claude");
  mkdirSync(config, { recursive: true });
  assert.equal(u.run({ env: { CLAUDE_CONFIG_DIR: config } }, "statusline", "--install").code, 0);
  const version = JSON.parse(readFileSync(new URL("../../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;
  assert.equal(readFileSync(join(home, "statusline.version"), "utf8").trim(), version, "a sync stamps the cache with its version");
  const line = () => u.run({ env: { WORKSTUB_API: "http://127.0.0.1:9" } }, "statusline").out.trim();
  const now = line();
  // What 0.6.7 left: its own line and script.
  const old = "Today 9 h · US$1,540.00 unbilled";
  writeFileSync(join(home, "statusline.txt"), old + "\n");
  writeFileSync(join(home, "statusline.sh"), "echo old\n");
  writeFileSync(join(home, "statusline.version"), "0.6.7\n");
  const start = async (id) => {
    rmSync(join(home, "describe-checked"), { force: true });
    assert.equal(u.hook("claude-code", { session_id: id, cwd: u.work("alder"), hook_event_name: "SessionStart", source: "startup" }).status, 0);
    for (let i = 0; i < 150 && !existsSync(join(home, "describe-checked")); i++) await new Promise((r) => setTimeout(r, 100));
  };
  await start("upd1");
  for (let i = 0; i < 150 && readFileSync(join(home, "statusline.version"), "utf8").trim() !== version; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(readFileSync(join(home, "statusline.version"), "utf8").trim(), version);
  assert.equal(line(), now, "the line as this version writes it");
  assert.notEqual(readFileSync(join(home, "statusline.sh"), "utf8"), "echo old\n", "this version's script");
});
