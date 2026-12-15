// Tasks, as a user meets them: a session where the agent names two tasks (workstub task, the
// second renamed with --update), synced to the account. Each task is its own entry with its own
// line, on the invoice too; the status line shows the current one; a rename reaches the account
// at the next sync.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, signIn, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const MIN = 60e3;
const ok = async (r) => { const x = await r; assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body; };
const today = () => new Date().toLocaleDateString("en-CA");
const zone = (ms) => { const m = -new Date(ms).getTimezoneOffset(), a = Math.abs(m); return `${m < 0 ? "-" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}${String(a % 60).padStart(2, "0")}`; };

test("two tasks in a session: two entries on the account, two invoice lines, the current task in the status line", async () => {
  const u = user(server);
  const cwd = u.work("radium");
  // Today, early enough that the hour ends before now (or before midnight).
  const t0 = Math.max(new Date().setHours(0, 5, 0, 0), Date.now() - 3 * 3600e3);
  const at = (m) => t0 + m * MIN;
  const hook = (m, p) => assert.equal(u.hookAt("claude-code", { session_id: "tk1", cwd, ...p }, at(m), zone(at(m))).status, 0);
  const task = (m, ...args) => {
    const r = u.run({ env: { CLAUDE_CODE_SESSION_ID: "tk1", WORKSTUB_NOW: new Date(at(m)).toISOString(), WORKSTUB_OFFSET: zone(at(m)) } }, "task", ...args);
    assert.equal(r.code, 0, r.out);
  };
  const tool = (m) => hook(m, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" } });
  hook(0, { hook_event_name: "SessionStart", source: "startup" });
  hook(0, { hook_event_name: "UserPromptSubmit", prompt: "fix the rounding" });
  task(0, "Fix tax rounding");
  for (let m = 4; m <= 28; m += 4) tool(m);
  task(30, "Add French invoices");
  for (let m = 32; m <= 40; m += 4) tool(m);

  assert.equal(u.ws("assign", "claude-code-tk1", "Radium").code, 0);
  await signIn(server, u, "tasks@example.com");
  const api = accountApi(server, u);
  await ok(api("PUT", "/v1/clients/Radium", { rate: 100 }));
  await ok(api("PATCH", "/v1/settings", { name: "Maya Lindqvist" }));
  assert.equal(u.ws("sync").code, 0);
  const entries = async () => (await ok(api("GET", `/v1/entries?from=${today()}&to=${today()}&client=Radium`))).entries.map((e) => [e.key.replace("claude-code-tk1|", ""), e.description, e.hours]);
  assert.deepEqual(await entries(), [[`${today()}|1`, "Fix tax rounding", 0.58], [`${today()}|2`, "Add French invoices", 0.17]], "exact hours; the day, 0.75 h, is already a quarter hour");

  // The session goes on: the second task gets a better line and more work.
  task(42, "--update", "Add French invoices for Canada");
  for (let m = 44; m <= 56; m += 4) tool(m);
  hook(59, { hook_event_name: "Stop" });
  hook(60, { hook_event_name: "SessionEnd", reason: "exit" });
  assert.equal(u.ws("sync").code, 0);
  assert.deepEqual(await entries(), [[`${today()}|1`, "Fix tax rounding", 0.5], [`${today()}|2`, "Add French invoices for Canada", 0.5]], "the grown session, sent again");

  // One line per task in what the invoice bills and on the timesheet; the invoice prints the
  // period's one line. The total is the session's hour, counted once.
  const p = await ok(api("POST", "/v1/documents", { client: "Radium", from: today(), to: today(), preview: true }));
  assert.deepEqual(p.lines.map((l) => [l.description, l.hours]), [["Fix tax rounding", 0.5], ["Add French invoices for Canada", 0.5]]);
  assert.equal(p.hours, 1);
  const files = await ok(api("POST", "/v1/documents", { client: "Radium", from: today(), to: today(), preview: "files", make: ["invoice", "timesheet"] }));
  // In drawing order: a preview's PREVIEW mark scrambles -layout's columns.
  const textOf = (f) => execFileSync("pdftotext", ["-raw", "-", "-"], { input: Buffer.from(f.data, "base64") }).toString();
  const [invoice, sheet] = ["invoice", "timesheet"].map((k) => files.files.find((f) => f.name.toLowerCase().includes(k)));
  assert.match(textOf(invoice), /Professional services\s+December \d+, \d{4}\s+1\.00\s+\$100\.00\s+\$100\.00/);
  assert.doesNotMatch(textOf(invoice), /Fix tax rounding/);
  const tasks = textOf(sheet); // a free account's timesheet preview: a PDF
  assert.match(tasks, /Fix tax rounding/);
  assert.match(tasks, /Add French invoices for Canada/);

  // The status line: the client, the current task, today's hours.
  const env = { ...u.env, CLAUDE_CONFIG_DIR: u.env.CLAUDE_CONFIG_DIR };
  assert.equal(u.run({ env }, "statusline", "--install").code, 0);
  const cmd = JSON.parse(readFileSync(join(env.CLAUDE_CONFIG_DIR, "settings.json"), "utf8")).statusLine.command;
  const shown = spawnSync(cmd, { shell: true, input: JSON.stringify({ session_id: "tk1", cwd }), encoding: "utf8", env }).stdout.trim();
  assert.match(shown, /^Radium · Add French invoices for Canada · Today 1 h · \$100\.00 │ /, shown);
});
