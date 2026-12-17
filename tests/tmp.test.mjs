// Tests leave nothing behind: no temporary folder, however a file is run or stopped (about 370 of
// them, 9.4 GB, were found in /tmp), and no helper downloaded from the real release by a hook.
import "./tmp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT, WIN, hook, hookAsync } from "./recorders.mjs";

const TMP = new URL("./tmp.mjs", import.meta.url).href;
const child = `await import(${JSON.stringify(TMP)}); const { mkdtempSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path"); mkdtempSync(join(tmpdir(), "left-")); console.log("made");`;
const own = () => { const dir = mkdtempSync(join(tmpdir(), "ws-tmp-")); return { dir, env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir } }; };

test("every test file that makes temporary folders imports tmp.mjs, which removes them", () => {
  const files = readdirSync(join(ROOT, "tests"), { recursive: true }).map((f) => f.replaceAll("\\", "/")).filter((f) => /(\.test|^blackbox\/harness)\.mjs$/.test(f));
  assert.ok(files.includes("blackbox/harness.mjs") && files.includes("recorder-golden.test.mjs"));
  const forgot = files.filter((f) => { const s = readFileSync(join(ROOT, "tests", f), "utf8"); return /\bmkdtemp/.test(s) && !/^import "\.\.?\/tmp\.mjs";$/m.test(s); });
  assert.deepEqual(forgot, []);
});

test("the folders go when the process ends, fails or is stopped", async () => {
  const { dir, env } = own();
  for (const [end, code] of [["", 0], ["throw new Error('failed')", 1]]) {
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", child + end], { env, encoding: "utf8" });
    assert.equal(r.status, code, r.stderr);
    assert.match(r.stdout, /made/);
    assert.deepEqual(readdirSync(dir), []);
  }
  if (WIN) return; // a signal there ends the process at once, with nothing run
  const p = spawn(process.execPath, ["--input-type=module", "-e", child + "setInterval(() => {}, 1000);"], { env });
  await new Promise((ok) => p.stdout.once("data", ok));
  p.kill("SIGTERM");
  assert.equal(await new Promise((ok) => p.once("exit", ok)), 143);
  assert.deepEqual(readdirSync(dir), []);
});

test("a background helper that outlives the test doesn't bring its folder back", { skip: WIN }, async () => {
  const { dir, env } = own();
  // As the recorder starts its sync: detached, writing in the user's folder once the test is over.
  const late = `const { spawn } = await import("node:child_process"); spawn("sh", ["-c", 'while [ -d "$1" ]; do sleep 0.1; done; mkdir -p "$1/home"; touch "$2"', "sh", tmpdir(), ${JSON.stringify(join(dir, "wrote"))}], { detached: true, stdio: "ignore" }).unref();`;
  assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", child + late], { env }).status, 0);
  const until = async (what, done) => { for (let i = 0; !done(); i++) { assert.ok(i < 100, what); await new Promise((ok) => setTimeout(ok, 100)); } };
  await until("the helper wrote after the test ended", () => existsSync(join(dir, "wrote")));
  await until("what it made is gone", () => readdirSync(dir).join() === "wrote");
});

test("a test's hook starts no background import, which would download the released helper", async () => {
  const home = join(own().dir, "home");
  mkdirSync(home);
  writeFileSync(join(home, "setup-done"), "");
  // Should one start all the same, this stands in for the helper: nothing is downloaded.
  const env = { ...process.env, WORKSTUB_HOME: home, WORKSTUB_BIN: process.execPath, WORKSTUB_DEV: "" };
  delete env.WORKSTUB_NO_CATCHUP;
  assert.equal(hook("claude-code", { session_id: "a", hook_event_name: "Stop" }, env).status, 0);
  assert.equal(await hookAsync("claude-code", { session_id: "b", hook_event_name: "Stop" }, env), 0);
  assert.ok(existsSync(join(home, "records")), "it recorded");
  assert.ok(!existsSync(join(home, "sync.log")), "and started nothing"); // the hook makes it when it starts one
});
