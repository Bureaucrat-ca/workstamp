// Staying up to date. Claude Code: `workstub autoupdate --on` turns on auto-update for the
// workstub marketplace in settings.json (merged, backed up, written whole or not at all; a file
// that isn't JSON is left alone). Codex (no plugin auto-update): `workstub update-check` keeps the
// latest release's version in the Workstub folder, asking GitHub at most once a day; the
// recorder only reads that file (tests/recorder-golden.test.mjs).
import "./tmp.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WIN, workstub } from "./recorders.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "ws-upd-"));
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), CLAUDE_CONFIG_DIR: join(dir, "claude"), WORKSTUB_API: "http://127.0.0.1:9" };
  mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  return { dir, env, file: join(env.CLAUDE_CONFIG_DIR, "settings.json"), ws: (...a) => workstub(a, { cwd: dir, env }) };
}
const SOURCE = { source: "github", repo: "bureaucrat-ca/workstub" };

test("autoupdate --on adds the workstub marketplace with autoUpdate, keeping everything else; --off turns it off", () => {
  const { file, ws } = setup();
  const mine = { theme: "dark", enabledPlugins: { "workstub@workstub": true }, extraKnownMarketplaces: { other: { source: { source: "git", url: "https://x.test/p.git" } } }, hooks: { Stop: [] } };
  writeFileSync(file, JSON.stringify(mine, null, 4));
  const on = ws("autoupdate", "--on");
  assert.equal(on.status, 0, on.stderr);
  assert.match(on.stdout, /updates Workstub automatically/);
  const got = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(got, { ...mine, extraKnownMarketplaces: { ...mine.extraKnownMarketplaces, workstub: { source: SOURCE, autoUpdate: true } } });
  assert.deepEqual(JSON.parse(readFileSync(file + ".before-workstub-autoupdate", "utf8")), mine, "backed up first");
  assert.match(ws("autoupdate").stdout, /on/);
  assert.equal(ws("autoupdate", "--on").status, 0, "again: no change, no error");
  assert.equal(ws("autoupdate", "--off").status, 0);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).extraKnownMarketplaces.workstub.autoUpdate, false);
  assert.match(ws("autoupdate").stdout, /off/);
});

test("an entry the user added (claude plugin marketplace add writes one) keeps its source; only autoUpdate changes", () => {
  const { file, ws } = setup();
  const local = { source: { source: "directory", path: "/home/dev/workstub" }, extra: 1 };
  writeFileSync(file, JSON.stringify({ extraKnownMarketplaces: { workstub: local } }));
  assert.equal(ws("autoupdate", "--on").status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).extraKnownMarketplaces.workstub, { ...local, autoUpdate: true });
});

test("no settings.json yet: made; one that isn't valid JSON (or isn't an object) is refused and left untouched", () => {
  const { file, ws } = setup();
  assert.equal(ws("autoupdate", "--on").status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { extraKnownMarketplaces: { workstub: { source: SOURCE, autoUpdate: true } } });
  for (const bad of ['{ "theme": "dark", // comment\n}', "[1,2]", ""]) {
    writeFileSync(file, bad);
    const r = ws("autoupdate", "--on");
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /isn't valid JSON|not changed/i);
    assert.equal(readFileSync(file, "utf8"), bad);
  }
});

// A fake GitHub answering the latest release.
async function github(tag) {
  const hits = [];
  const srv = createServer((req, res) => { hits.push(req.headers["user-agent"]); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ tag_name: tag })); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${srv.address().port}/latest`, hits, close: () => srv.close() };
}
// spawnSync would block the fake server in this process.
const run = (env, ...a) => new Promise((ok) => { const p = spawn(WIN ? "powershell.exe" : join(ROOT, "bin", "workstub"), WIN ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "bin", "workstub.ps1"), ...a] : a, { env: { ...env, WORKSTUB_DEV: "1" } }); let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d)); p.on("exit", (code) => ok({ code, out })); });

test("update-check keeps the latest release's version, asks at most once a day, and never fails", async () => {
  const { env } = setup();
  const gh = await github("v9.8.7");
  const e = { ...env, WORKSTUB_UPDATE_URL: gh.url };
  const cache = join(env.WORKSTUB_HOME, "latest-release.txt");
  assert.equal((await run(e, "update-check")).code, 0);
  assert.equal(readFileSync(cache, "utf8"), "9.8.7\n");
  assert.equal((await run(e, "update-check")).code, 0);
  assert.equal(gh.hits.length, 1, "once a day");
  assert.match(gh.hits[0], /^workstub/);
  const old = (Date.now() - 25 * 3600e3) / 1000;
  utimesSync(cache, old, old);
  gh.close();
  // Unreachable now: the old answer stays, and it's not asked again for a day.
  assert.equal((await run(e, "update-check")).code, 0);
  assert.equal(readFileSync(cache, "utf8"), "9.8.7\n");
  assert.ok(Date.now() - statSync(cache).mtimeMs < 60e3);
  // A tag that isn't a version is never kept.
  const odd = await github("v1.2.3; rm -rf /");
  utimesSync(cache, old, old);
  assert.equal((await run({ ...e, WORKSTUB_UPDATE_URL: odd.url }, "update-check")).code, 0);
  assert.equal(readFileSync(cache, "utf8"), "9.8.7\n");
  odd.close();
  const fresh = setup();
  assert.equal((await run({ ...fresh.env, WORKSTUB_UPDATE_URL: "http://127.0.0.1:9/x" }, "update-check")).code, 0);
  assert.equal(readFileSync(join(fresh.env.WORKSTUB_HOME, "latest-release.txt"), "utf8"), "", "checked, nothing known");
  assert.ok(existsSync(join(fresh.env.WORKSTUB_HOME, "latest-release.txt")));
});
