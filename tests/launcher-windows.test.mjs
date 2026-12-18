// The Windows launcher (bin/workstub.ps1) as a user gets it: no helper yet, it downloads the
// compressed binary from the release, checks it against the plugin's own bin/SHA256SUMS and runs
// it; after an update it runs the helper already here at once while the new one downloads in the
// background; two launches at once download once. The release is served from this computer
// (WORKSTUB_RELEASES_URL, which the launcher accepts only for 127.0.0.1).
//   WORKSTUB_TEST_EXE=<the built workstub-windows-x64.exe>  the release's real helper (the release
//   workflow); else small console programs compiled here stand in for it.
// Windows only, under Windows PowerShell 5.1; run by the release workflow (not on every push).
import "./tmp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import { ROOT, WIN } from "./recorders.mjs";

const NAME = "workstub-windows-x64.exe";
const sha = (b) => createHash("sha256").update(b).digest("hex");
// One shell, the one every Windows has (the recorder's hooks start the launcher with it too); the
// release workflow keeps this run short.
const shells = WIN ? [["Windows PowerShell 5.1", "powershell.exe"]] : [];
const realExe = process.env.WORKSTUB_TEST_EXE || "";

const scratch = WIN ? mkdtempSync(join(tmpdir(), "ws-winlaunch-")) : "";
after(() => { if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); });

// A console program that prints "<tag> ran: <args>", compiled with Windows PowerShell's C# compiler.
function program(tag) {
  const out = join(scratch, `${tag.replaceAll(" ", "-")}.exe`), src = out.replace(/\.exe$/, ".cs");
  writeFileSync(src, `public static class P { public static int Main(string[] a) { System.Console.WriteLine("${tag} ran: " + string.Join(" ", a)); return 0; } }\n`);
  const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -Path '${src}' -OutputAssembly '${out}' -OutputType ConsoleApplication`], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(out);
}

// Runs a command and collects its output without blocking this process (the fake release answers
// from it meanwhile).
function run(cmd, args, env) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env, windowsHide: true });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}
const until = async (ok, ms = 60_000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 250)); } return true; };

// A copy of the plugin at version 9.9.9 whose sums vouch for `binary`, a release serving it, and a
// Workstub folder. slow: ms the release waits before answering.
async function setup(binary, { slow = 0, sums } = {}) {
  const dir = mkdtempSync(join(scratch, "case-"));
  const plugin = join(dir, "plugin");
  mkdirSync(join(plugin, "bin"), { recursive: true });
  mkdirSync(join(plugin, "hooks"));
  mkdirSync(join(plugin, ".claude-plugin"));
  cpSync(join(ROOT, "bin", "workstub.ps1"), join(plugin, "bin", "workstub.ps1"));
  cpSync(join(ROOT, "hooks", "home.ps1"), join(plugin, "hooks", "home.ps1"));
  writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), '{\n  "version": "9.9.9"\n}\n');
  const gz = gzipSync(binary);
  writeFileSync(join(plugin, "bin", "SHA256SUMS"), sums ?? `${sha(binary)}  ${NAME}\n${sha(gz)}  ${NAME}.gz\n`);
  const files = { [`/v9.9.9/${NAME}`]: binary, [`/v9.9.9/${NAME}.gz`]: gz };
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    setTimeout(() => {
      const body = files[req.url];
      if (!body) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "Content-Length": body.length }).end(body);
    }, slow);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const home = join(dir, "home");
  const env = { ...process.env, WORKSTUB_HOME: home, WORKSTUB_BIN: "", WORKSTUB_DEV: "", WORKSTUB_FETCH_ONLY: "", WORKSTUB_RELEASES_URL: `http://127.0.0.1:${server.address().port}` };
  const launch = (ps, ...args) => run(ps, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(plugin, "bin", "workstub.ps1"), ...args], env);
  return { home, bin: join(home, "bin"), asked, launch, close: () => new Promise((r) => server.close(r)) };
}

describe("the Windows launcher downloading the helper", { skip: !WIN && "Windows only" }, () => {
  let fresh, older, newer;
  before(() => {
    fresh = realExe ? readFileSync(realExe) : program("the downloaded helper");
    older = program("the older helper");
    newer = program("the new helper");
  });
  const freshOut = () => (realExe ? /workstub/i : /the downloaded helper ran: help/);

  for (const [label, ps] of shells) {
    test(`${label}: a first install downloads the compressed helper, checks it and runs it`, async () => {
      const t = await setup(fresh);
      try {
        const r = await t.launch(ps, "help");
        assert.equal(r.code, 0, r.stderr + r.stdout);
        assert.match(r.stdout, freshOut());
        assert.deepEqual(t.asked, [`/v9.9.9/${NAME}.gz`]);
        assert.ok(existsSync(join(t.bin, "workstub-9.9.9.exe")));
        // Once there, it runs without asking the release again.
        assert.equal((await t.launch(ps, "help")).code, 0);
        assert.equal(t.asked.length, 1);
      } finally { await t.close(); }
    });

    test(`${label}: a helper the plugin's sums don't vouch for is refused and not kept`, async () => {
      const t = await setup(newer, { sums: `${"0".repeat(64)}  ${NAME}\n${"0".repeat(64)}  ${NAME}.gz\n` });
      try {
        const r = await t.launch(ps, "status");
        assert.notEqual(r.code, 0);
        assert.doesNotMatch(r.stdout, /ran:/);
        assert.match(r.stderr, /checksum/);
        assert.ok(!existsSync(join(t.bin, "workstub-9.9.9.exe")));
      } finally { await t.close(); }
    });

    test(`${label}: after an update, the helper here runs at once; the new one arrives in the background and the old one goes`, async () => {
      const t = await setup(newer, { slow: 4000 });
      try {
        mkdirSync(t.bin, { recursive: true });
        writeFileSync(join(t.bin, "workstub-9.9.8.exe"), older);
        const t0 = Date.now();
        const r = await t.launch(ps, "status");
        assert.equal(r.code, 0, r.stderr + r.stdout);
        assert.match(r.stdout, /the older helper ran: status/);
        assert.ok(Date.now() - t0 < 4000 + 3000, "it didn't wait for the download");
        assert.ok(await until(() => existsSync(join(t.bin, "workstub-9.9.9.exe")) && !existsSync(join(t.bin, "workstub-9.9.8.exe"))), `the new helper in place, the old one gone (asked: ${t.asked.join(", ")})`);
        assert.match((await t.launch(ps, "status")).stdout, /the new helper ran: status/);
        assert.deepEqual(t.asked, [`/v9.9.9/${NAME}.gz`]);
      } finally { await t.close(); }
    });

    // A session started before an update keeps its plugin's launcher: a newer helper here runs.
    test(`${label}: a newer helper here runs, even when this version's own is here too`, async () => {
      const t = await setup(fresh);
      try {
        mkdirSync(t.bin, { recursive: true });
        writeFileSync(join(t.bin, "workstub-9.9.9.exe"), older);
        writeFileSync(join(t.bin, "workstub-9.10.0.exe"), newer);
        const r = await t.launch(ps, "status");
        assert.equal(r.code, 0, r.stderr + r.stdout);
        assert.match(r.stdout, /the new helper ran: status/);
        assert.deepEqual(t.asked, []);
      } finally { await t.close(); }
    });

    test(`${label}: two launches at once download once, and both run the helper`, async () => {
      const t = await setup(newer, { slow: 3000 });
      try {
        const [a, b] = await Promise.all([t.launch(ps, "one"), t.launch(ps, "two")]);
        assert.equal(a.code, 0, a.stderr);
        assert.equal(b.code, 0, b.stderr);
        assert.match(a.stdout, /the new helper ran: one/);
        assert.match(b.stdout, /the new helper ran: two/);
        assert.deepEqual(t.asked, [`/v9.9.9/${NAME}.gz`]);
      } finally { await t.close(); }
    });
  }
});
