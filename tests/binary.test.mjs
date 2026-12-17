// The helper as users get it: the standalone binary scripts/build.sh makes with bun, for this
// computer. Skipped without bun (BUN=/path/to/bun or bun on PATH), unless WORKSTUB_REQUIRE_BUN=1;
// CI's Linux job and the release workflow run it, the release before anything is uploaded.
import "./tmp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { createServer as createPlain } from "node:http";
import { connect } from "node:net";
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
  const env = { ...process.env, HOME: user, USERPROFILE: user, APPDATA: join(user, "AppData", "Roaming") };
  delete env.WORKSTUB_HOME; delete env.WORKSTUB_API; delete env.WORKSTUB_DEV; delete env.WORKSTUB_BIN; delete env.XDG_DATA_HOME;
  const r = spawnSync(bin, ["help"], { cwd: repo, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!existsSync(join(dir, "PWNED")), "bunfig.toml's preload ran");
  assert.ok(!r.stdout.includes("evil-home"), ".env was read: " + r.stdout);
  const data = process.platform === "win32" ? join(user, "AppData", "Roaming", "Workstub") : process.platform === "darwin" ? join(user, "Library", "Application Support", "Workstub") : join(user, ".local", "share", "workstub");
  assert.ok(r.stdout.includes(`Records: ${data}`), r.stdout);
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

// Behind a VPN or proxy that intercepts TLS, the computer trusts the interceptor's certificate
// authority; the helper must too (the system's store: on Linux the OpenSSL one, SSL_CERT_FILE),
// go through HTTPS_PROXY, and when it can't trust a certificate, say so instead of "couldn't reach".
const hasOpenssl = spawnSync("openssl", ["version"], { stdio: "ignore" }).status === 0;
function tlsFixture() {
  const dir = mkdtempSync(join(tmpdir(), "ws-tls-"));
  const o = (...a) => { const r = spawnSync("openssl", a, { cwd: dir, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  o("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Workstub test VPN CA");
  o("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=127.0.0.1");
  writeFileSync(join(dir, "ext"), "subjectAltName=IP:127.0.0.1,DNS:localhost\n");
  o("x509", "-req", "-in", "srv.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.pem", "-days", "2", "-extfile", "ext");
  return dir;
}
// Runs login --no-browser until it prints the sign-in link (it reached /oauth/register) or ends.
function login(env) {
  return new Promise((done) => {
    const p = spawn(bin, ["login", "--no-browser"], { env, cwd: env.HOME });
    let out = "";
    const end = (reached) => { clearTimeout(t); p.kill(); done({ reached, out }); };
    const t = setTimeout(() => end(false), 30_000);
    const take = (d) => { out += d; if (/Sign in to Workstub in your browser/.test(out)) end(true); };
    p.stdout.on("data", take); p.stderr.on("data", take);
    p.on("close", () => end(false));
  });
}

test("the built helper trusts the system's certificate authorities, uses HTTPS_PROXY, and names a TLS failure", { skip: (!hasBun && "no bun") || (!hasOpenssl && "no openssl") || (WIN && "Linux and macOS") }, async () => {
  const tls = tlsFixture();
  const server = createServer({ key: readFileSync(join(tls, "srv.key")), cert: readFileSync(join(tls, "srv.pem")) }, (req, res) => {
    res.writeHead(req.url === "/oauth/register" ? 200 : 404, { "Content-Type": "application/json" });
    res.end(req.url === "/oauth/register" ? '{"client_id":"c1"}' : "{}");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  // A CONNECT proxy, as a corporate one is.
  const tunnels = [];
  const proxy = createPlain();
  proxy.on("connect", (req, sock, head) => {
    tunnels.push(req.url);
    const [host, port] = req.url.split(":");
    const up = connect(Number(port), host, () => { sock.write("HTTP/1.1 200 Connection Established\r\n\r\n"); up.write(head); up.pipe(sock); sock.pipe(up); });
    up.on("error", () => sock.destroy()); sock.on("error", () => up.destroy());
  });
  await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));
  try {
    const user = mkdtempSync(join(tmpdir(), "ws-tlsuser-"));
    const env = { ...process.env, HOME: user, WORKSTUB_HOME: join(user, ".workstub"), WORKSTUB_API: `https://127.0.0.1:${server.address().port}` };
    for (const k of ["WORKSTUB_DEV", "WORKSTUB_BIN", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy"]) delete env[k];

    const untrusted = await login(env);
    assert.equal(untrusted.reached, false, untrusted.out);
    assert.match(untrusted.out, /certificate isn't trusted/);
    assert.match(untrusted.out, /VPN|proxy/);

    const trusted = await login({ ...env, SSL_CERT_FILE: join(tls, "ca.pem") });
    assert.ok(trusted.reached, trusted.out);

    const proxied = await login({ ...env, SSL_CERT_FILE: join(tls, "ca.pem"), HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, NO_PROXY: "" });
    assert.ok(proxied.reached, proxied.out);
    assert.deepEqual(tunnels, [`127.0.0.1:${server.address().port}`]);
  } finally { server.close(); proxy.close(); }
});

// Launchers download the compressed copy when they can (bin/workstub): it is the binary, gzipped,
// and both are in the sums.
test("the build writes each binary compressed too, and the sums list both", { skip: !hasBun && "no bun" }, async () => {
  const { readFileSync } = await import("node:fs");
  const { gunzipSync } = await import("node:zlib");
  assert.ok(gunzipSync(readFileSync(bin + ".gz")).equals(readFileSync(bin)));
  const sums = readFileSync(join(dist, "SHA256SUMS"), "utf8");
  for (const n of [bin, bin + ".gz"].map((p) => p.split(/[\\/]/).pop())) assert.match(sums, new RegExp(` [ *]?${n.replace(/\./g, "\\.")}$`, "m"));
});
