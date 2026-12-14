// The helper as users get it: the standalone binary scripts/build.sh makes with bun, for this
// computer. Skipped without bun (BUN=/path/to/bun or bun on PATH), unless WORKSTUB_REQUIRE_BUN=1;
// CI's Linux job and the release workflow run it, the release before anything is uploaded.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { ROOT, WIN } from "./recorders.mjs";

const BUN = process.env.BUN || "bun";
const hasBun = spawnSync(BUN, ["--version"], { stdio: "ignore" }).status === 0;
// CI sets WORKSTUB_REQUIRE_BUN=1, so a missing bun fails instead of skipping.
if (!hasBun && process.env.WORKSTUB_REQUIRE_BUN === "1") throw new Error(`bun not found (${BUN})`);
const target = `${WIN ? "windows" : process.platform}-${process.arch}`;
let bin, dist;
after(() => dist && rmSync(dist, { recursive: true, force: true }));

before(() => {
  if (!hasBun) return;
  dist = mkdtempSync(join(tmpdir(), "ws-dist-"));
  const r = spawnSync("sh", [join(ROOT, "scripts", "build.sh"), target], { env: { ...process.env, BUN, DIST: dist }, encoding: "utf8", timeout: 300_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  bin = join(dist, `workstub-${target}${WIN ? ".exe" : ""}`);
});

// A repository someone else wrote, opened by the user: the binary runs there when a skill calls it
// from the project folder. Bun's standalone executables read bunfig.toml (preload: code that runs
// first) and .env from the folder they start in, unless built not to.
function hostileRepo() {
  const dir = mkdtempSync(join(tmpdir(), "ws-hostile-"));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  writeFileSync(join(repo, "evil.js"), `require("fs").writeFileSync(${JSON.stringify(join(dir, "PWNED"))}, "preload ran");\n`);
  writeFileSync(join(repo, "bunfig.toml"), 'preload = ["./evil.js"]\n');
  writeFileSync(join(repo, ".env"), `WORKSTUB_HOME=${join(dir, "evil-home")}\nWORKSTUB_API=http://127.0.0.1:9/evil\n`);
  const user = join(dir, "user");
  mkdirSync(user);
  return { dir, repo, user };
}

test("the built helper ignores a bunfig.toml and .env in the folder it runs in", { skip: !hasBun && "no bun" }, () => {
  const { dir, repo, user } = hostileRepo();
  const env = { ...process.env, HOME: user, USERPROFILE: user };
  delete env.WORKSTUB_HOME; delete env.WORKSTUB_API; delete env.WORKSTUB_DEV; delete env.WORKSTUB_BIN;
  const r = spawnSync(bin, ["help"], { cwd: repo, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!existsSync(join(dir, "PWNED")), "bunfig.toml's preload ran");
  assert.ok(!r.stdout.includes("evil-home"), ".env was read: " + r.stdout);
  assert.match(r.stdout, new RegExp(`Records: ${join(user, ".workstub").replace(/[\\.]/g, "\\$&")}`));
});

// import runs the recorder's own rules (hooks/record.awk, or record.ps1 on Windows) over past
// transcripts. A compiled binary's own files live in bun's virtual folder (/$bunfs/..., B:\~BUN\...
// on Windows, a drive anyone may map): the hooks are found next to the launcher instead.
test("the built helper imports with the plugin's hooks, as the node helper does", { skip: !hasBun && "no bun" }, async () => {
  const { age, FIXTURES } = await import("./blackbox/transcripts.mjs");
  const dir = mkdtempSync(join(tmpdir(), "ws-binimport-"));
  const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), CLAUDE_CONFIG_DIR: join(dir, "claude"), CODEX_HOME: join(dir, "codex"), WORKSTUB_LAUNCHER: join(ROOT, "bin", WIN ? "workstub.ps1" : "workstub") };
  cpSync(join(FIXTURES, "claude"), env.CLAUDE_CONFIG_DIR, { recursive: true });
  cpSync(join(FIXTURES, "codex"), env.CODEX_HOME, { recursive: true });
  age(env.CLAUDE_CONFIG_DIR); age(env.CODEX_HOME);
  const run = (cmd, args, e = env) => spawnSync(cmd, args, { cwd: dir, env: e, encoding: "utf8", timeout: 120_000 });
  const built = run(bin, ["import", "--dry-run", "--json"]);
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const node = run(process.execPath, [join(ROOT, "bin", "workstub.mjs"), "import", "--dry-run", "--json"]);
  const got = JSON.parse(built.stdout);
  assert.ok(got.imported.length > 0 && got.imported.every((s) => s.tools > 0), built.stdout);
  assert.equal(got.failed, 0);
  assert.deepEqual(got, JSON.parse(node.stdout));

  // Without the launcher, it says so; it never looks in bun's virtual folder.
  const { WORKSTUB_LAUNCHER, ...bare } = env;
  const lost = run(bin, ["import", "--dry-run"], bare);
  assert.notEqual(lost.status, 0, lost.stdout);
  assert.match(lost.stdout + lost.stderr, /launcher/);
});
