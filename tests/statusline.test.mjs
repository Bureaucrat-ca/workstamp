// The status line on this computer, through the helper: --install wraps the user's own status
// line and --uninstall puts it back; the script Claude Code runs reads only the local cache. Runs
// on every system the plugin does (sh on macOS and Linux, Windows PowerShell on Windows).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { workstub } from "./recorders.mjs";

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
