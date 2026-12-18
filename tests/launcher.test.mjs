// The sh launcher (bin/workstub) downloading the helper's binary: it runs only a binary whose
// sha256 is in the plugin's own bin/SHA256SUMS, never one vouched for by the release it came from
// (a release's files can be replaced). The network is a fake curl on PATH that serves files from
// a folder and logs how it was called.
import "./tmp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT, WIN } from "./recorders.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const target = () => `${process.platform === "darwin" ? "darwin" : "linux"}-${process.arch === "arm64" ? "arm64" : "x64"}`;

// A copy of the plugin (launcher, the folder rules it shares with the recorder, manifest, sums)
// and a fake release.
function setup({ sums, slow = 0 }) {
  const dir = mkdtempSync(join(tmpdir(), "ws-launch-"));
  const plugin = join(dir, "plugin");
  mkdirSync(join(plugin, "bin"), { recursive: true });
  mkdirSync(join(plugin, ".claude-plugin"));
  cpSync(join(ROOT, "bin", "workstub"), join(plugin, "bin", "workstub"));
  mkdirSync(join(plugin, "hooks"));
  cpSync(join(ROOT, "hooks", "home.sh"), join(plugin, "hooks", "home.sh"));
  writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), '{\n  "version": "9.9.9"\n}\n');
  const release = join(dir, "release");
  mkdirSync(release);
  const binary = `#!/bin/sh\necho "the downloaded helper ran: $*"\n`;
  writeFileSync(join(release, `workstub-${target()}`), binary);
  writeFileSync(join(release, `workstub-${target()}.gz`), gzipSync(binary));
  // The release vouches for its own binary, as an attacker who replaced both would.
  writeFileSync(join(release, "SHA256SUMS"), `${sha(binary)}  workstub-${target()}\n`);
  if (sums != null) writeFileSync(join(plugin, "bin", "SHA256SUMS"), sums(sha(binary), `workstub-${target()}`, sha(gzipSync(binary))));
  const fake = join(dir, "fakebin");
  mkdirSync(fake);
  // curl ... -o <file> <url>: copies release/<last part of url> to <file>; logs its arguments.
  writeFileSync(join(fake, "curl"), `#!/bin/sh\necho "$*" >> '${join(dir, "curl.log")}'\nout=; url=\nwhile [ $# -gt 0 ]; do case $1 in -o) out=$2; shift 2 ;; -*) shift ;; *) url=$1; shift ;; esac; done\n${slow ? `sleep ${slow}\n` : ""}cp '${release}'/"\${url##*/}" "$out"\n`);
  chmodSync(join(fake, "curl"), 0o755);
  const run = (...args) => spawnSync("sh", [join(plugin, "bin", "workstub"), ...args], { env: { ...process.env, PATH: `${fake}:${process.env.PATH}`, WORKSTUB_HOME: join(dir, "home"), WORKSTUB_BIN: "", WORKSTUB_DEV: "" }, encoding: "utf8" });
  const start = (...args) => spawn("sh", [join(plugin, "bin", "workstub"), ...args], { env: { ...process.env, PATH: `${fake}:${process.env.PATH}`, WORKSTUB_HOME: join(dir, "home"), WORKSTUB_BIN: "", WORKSTUB_DEV: "" } });
  return { dir, run, start, release, gz: sha(gzipSync(binary)), log: () => readFileSync(join(dir, "curl.log"), "utf8") };
}

test("the launcher runs a downloaded binary whose sha256 is in the plugin's SHA256SUMS", { skip: WIN }, () => {
  const { run, log } = setup({ sums: (h, n) => `${h}  ${n}\n` });
  const r = run("status");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /the downloaded helper ran: status/);
  assert.ok(!/SHA256SUMS/.test(log()), "the release's own SHA256SUMS isn't needed");
  assert.match(log(), /--proto =https/);
  assert.match(log(), /--proto-redir =https/);
});

test("the launcher refuses a binary the plugin's SHA256SUMS doesn't vouch for, whatever the release says", { skip: WIN }, () => {
  for (const sums of [(h, n) => `${"0".repeat(64)}  ${n}\n`, (h) => `${h}  workstub-other\n`, null]) {
    const { dir, run } = setup({ sums });
    const r = run("status");
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.stdout, /helper ran/);
    assert.match(r.stderr, /checksum|SHA256SUMS/);
    assert.ok(!existsSync(join(dir, "home", "bin", "workstub-9.9.9")), "nothing kept");
  }
});

test("the plugin's SHA256SUMS lists every release binary (and, from 0.6.23, each one compressed)", () => {
  const names = readFileSync(join(ROOT, "bin", "SHA256SUMS"), "utf8").trim().split("\n").map((l) => { const m = /^([0-9a-f]{64}) [ *](\S+)$/.exec(l); assert.ok(m, l); return m[2]; });
  const raw = ["workstub-darwin-arm64", "workstub-darwin-x64", "workstub-linux-arm64", "workstub-linux-x64", "workstub-windows-x64.exe"];
  assert.deepEqual(names.filter((n) => !n.endsWith(".gz")).sort(), raw);
  const gz = names.filter((n) => n.endsWith(".gz")).sort();
  assert.ok(!gz.length || JSON.stringify(gz) === JSON.stringify(raw.map((n) => n + ".gz")), gz.join(" "));
});

// The compressed binary (about 40% of the size) when the plugin's sums vouch for it: its sum is
// checked, then the binary's.
test("the launcher downloads the compressed binary when the sums list it", { skip: WIN }, () => {
  const { run, log } = setup({ sums: (h, n, gz) => `${h}  ${n}\n${gz}  ${n}.gz\n` });
  const r = run("status");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /the downloaded helper ran: status/);
  assert.match(log(), /\.gz$/m);
  assert.equal(log().trim().split("\n").length, 1);
});

test("a compressed binary whose own sum is right but whose contents aren't is refused", { skip: WIN }, () => {
  const { dir, run, release } = setup({ sums: (h, n) => `${"0".repeat(64)}  ${n}\n${sha(gzipSync("x"))}  ${n}.gz\n` });
  writeFileSync(join(release, `workstub-${target()}.gz`), gzipSync("x"));
  const r = run("status");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /checksum/);
  assert.ok(!existsSync(join(dir, "home", "bin", "workstub-9.9.9")));
});

// Every hook and command starts the launcher: while one downloads, the others wait for it.
test("launches at the same time download the binary once", { skip: WIN }, async () => {
  const { start, log } = setup({ sums: (h, n, gz) => `${h}  ${n}\n${gz}  ${n}.gz\n`, slow: 1 });
  const outs = await Promise.all(Array.from({ length: 5 }, (_, i) => new Promise((done) => {
    const p = start("status", String(i)); let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", (code) => done({ code, out }));
  })));
  for (const [i, o] of outs.entries()) { assert.equal(o.code, 0); assert.match(o.out, new RegExp(`helper ran: status ${i}`)); }
  assert.equal(log().trim().split("\n").length, 1, log());
});

test("a download left by a launcher that died is taken over", { skip: WIN }, () => {
  const { dir, run } = setup({ sums: (h, n, gz) => `${h}  ${n}\n${gz}  ${n}.gz\n` });
  const lock = join(dir, "home", "bin", ".download-9.9.9");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "pid"), "999999\n");
  const r = run("status");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(lock));
});

// After a plugin update the new version's binary isn't here yet. On a slow link its download can
// take many minutes, and every hook's sync would wait for it: instead the newest binary already
// here runs at once, the new one downloads in the background, and once it's in place the older
// ones are removed.
const oldHelper = (dir, version, text = `the ${version} helper ran`) => {
  const path = join(dir, "home", "bin", `workstub-${version}`);
  mkdirSync(join(dir, "home", "bin"), { recursive: true });
  writeFileSync(path, `#!/bin/sh\necho "${text}: $*"\n`);
  chmodSync(path, 0o755);
  return path;
};
const until = async (ok, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (ok()) return true; return ok(); };

test("after an update, the binary already here runs at once while the new one downloads in the background", { skip: WIN }, async () => {
  const { dir, run, log } = setup({ sums: (h, n, gz) => `${h}  ${n}\n${gz}  ${n}.gz\n`, slow: 3 });
  const older = oldHelper(dir, "9.9.7");
  const old = oldHelper(dir, "9.9.8");
  const t0 = Date.now();
  const r = run("sync", "--quiet");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /the 9\.9\.8 helper ran: sync --quiet/, "the newest one here");
  assert.ok(Date.now() - t0 < 2500, `didn't wait for the download (${Date.now() - t0} ms)`);
  const fresh = join(dir, "home", "bin", "workstub-9.9.9");
  assert.ok(await until(() => existsSync(fresh) && !existsSync(old)), "the new binary arrives, then the older ones go");
  assert.ok(!existsSync(older));
  assert.equal(log().trim().split("\n").length, 1, "downloaded once");
  assert.match(run("status").stdout, /the downloaded helper ran: status/);
});

test("while the new binary downloads, more launches run the one here and start no second download", { skip: WIN }, async () => {
  const { dir, run, log } = setup({ sums: (h, n, gz) => `${h}  ${n}\n${gz}  ${n}.gz\n`, slow: 3 });
  oldHelper(dir, "9.9.8");
  for (let i = 0; i < 4; i++) assert.match(run("status", String(i)).stdout, new RegExp(`9\\.9\\.8 helper ran: status ${i}`));
  assert.ok(await until(() => existsSync(join(dir, "home", "bin", "workstub-9.9.9"))));
  assert.equal(log().trim().split("\n").length, 1, log());
});

test("a newer binary here is kept: only older ones are removed once this version's is in place", { skip: WIN }, async () => {
  const { dir, run } = setup({ sums: (h, n, gz) => `${h}  ${n}\n${gz}  ${n}.gz\n` });
  const older = oldHelper(dir, "9.9.1");
  run("status");
  assert.ok(await until(() => existsSync(join(dir, "home", "bin", "workstub-9.9.9")) && !existsSync(older)), "9.9.9 arrives, 9.9.1 goes");
  // A newer one (another plugin on this computer, Claude Code's or Codex's) runs, and stays.
  const newer = oldHelper(dir, "9.10.0");
  const alsoNewer = oldHelper(dir, "9.9.10");
  assert.match(run("status").stdout, /9\.10\.0 helper ran/);
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(existsSync(newer) && existsSync(alsoNewer), "9.10.0 and 9.9.10, newer than 9.9.9, stay");
});

// Agent sessions keep the plugin they started with, and its launcher. A session started before an
// update would go on running its own, older helper, which counts hours its own way: with a newer
// helper here (the update's, downloaded by a newer launcher), every launcher runs that one.
test("a newer helper here runs, even when this version's own is here too", { skip: WIN }, async () => {
  const { dir, run, log } = setup({ sums: (h, n, gz) => `${h}  ${n}\n${gz}  ${n}.gz\n` });
  oldHelper(dir, "9.9.9", "this version's helper ran");
  oldHelper(dir, "9.10.0");
  assert.match(run("sync", "--quiet").stdout, /the 9\.10\.0 helper ran: sync --quiet/);
  assert.ok(!existsSync(join(dir, "curl.log")) || log().trim() === "", "nothing downloaded");
  rmSync(join(dir, "home", "bin", "workstub-9.10.0"));
  assert.match(run("status").stdout, /this version's helper ran: status/, "without it, its own");
});
