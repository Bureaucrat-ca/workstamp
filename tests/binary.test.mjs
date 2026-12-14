// The helper as users get it: the standalone binary scripts/build.sh makes with bun, for this
// computer. Skipped without bun (BUN=/path/to/bun or bun on PATH), unless WORKSTUB_REQUIRE_BUN=1;
// CI's Linux job and the release workflow run it, the release before anything is uploaded.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { ROOT, WIN } from "./recorders.mjs";

const BUN = process.env.BUN || "bun";
const hasBun = spawnSync(BUN, ["--version"], { stdio: "ignore" }).status === 0;
// CI sets WORKSTUB_REQUIRE_BUN=1, so a missing bun fails instead of skipping.
if (!hasBun && process.env.WORKSTUB_REQUIRE_BUN === "1") throw new Error(`bun not found (${BUN})`);
const target = `${WIN ? "windows" : process.platform}-${process.arch}`;
let bin;

before(() => {
  if (!hasBun) return;
  const dist = mkdtempSync(join(tmpdir(), "ws-dist-"));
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
