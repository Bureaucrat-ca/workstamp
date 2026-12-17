// On a real Mac (CI's macOS job, WORKSTUB_MAC_TRUST_TEST=1, with sudo): a certificate authority
// trusted in the System keychain, as a VPN like Cloudflare WARP installs one, and a server whose
// certificate it signed. The helper's fetch (bun, --use-system-ca, lib/net.mjs) must reach it.
// Changes the System keychain, so it never runs elsewhere; the authority is removed after.
import "./tmp.mjs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./recorders.mjs";

const run = process.platform === "darwin" && process.env.WORKSTUB_MAC_TRUST_TEST === "1";
const BUN = process.env.BUN || "bun";
// Not spawnSync: the test server is in this process and must keep answering.
const sh = (cmd, args, env) => new Promise((ok) => execFile(cmd, args, { encoding: "utf8", timeout: 40_000, env: { ...process.env, ...env } }, (e, stdout, stderr) => ok({ status: e ? e.code ?? 1 : 0, stdout, stderr })));

test("behind a VPN whose authority the Mac trusts, the helper still connects", { skip: !run && "only on CI's Mac", timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-mactrust-"));
  const ca = join(dir, "ca.pem");
  writeFileSync(join(dir, "ca.cnf"), "[req]\ndistinguished_name=dn\n[dn]\n[v3_ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n");
  writeFileSync(join(dir, "leaf.ext"), "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n");
  const ssl = (...a) => execFileSync("openssl", a, { cwd: dir, stdio: "pipe", timeout: 60_000 });
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Workstub Test VPN CA", "-config", "ca.cnf", "-extensions", "v3_ca");
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "s.key", "-out", "s.csr", "-subj", "/CN=localhost");
  ssl("x509", "-req", "-in", "s.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "s.pem", "-days", "2", "-extfile", "leaf.ext");
  // sudo -n and a time limit: a password prompt fails the test instead of hanging it.
  const sudo = (...a) => { try { return execFileSync("sudo", ["-n", ...a], { stdio: "pipe", timeout: 60_000 }); } catch (e) { throw new Error(`sudo ${a.join(" ")}: ${e.stderr || e.message}`); } };
  sudo("security", "add-trusted-cert", "-d", "-r", "trustRoot", "-k", "/Library/Keychains/System.keychain", ca);
  after(() => { for (const a of [["remove-trusted-cert", "-d", ca], ["delete-certificate", "-c", "Workstub Test VPN CA", "/Library/Keychains/System.keychain"]]) spawnSync("sudo", ["-n", "security", ...a], { timeout: 60_000 }); rmSync(dir, { recursive: true, force: true }); });

  const server = createServer({ key: readFileSync(join(dir, "s.key")), cert: readFileSync(join(dir, "s.pem")) }, (req, res) => {
    res.writeHead(req.url === "/oauth/register" ? 200 : 404, { "Content-Type": "application/json" });
    res.end(req.url === "/oauth/register" ? '{"client_id":"c1"}' : "{}");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  after(() => server.close());
  const url = `https://localhost:${server.address().port}/api/config`;
  // Bun alone, for the record: what lib/net.mjs makes up for when it fails.
  const script = join(dir, "probe.mjs");
  writeFileSync(script, `let plain; try { await fetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(20_000) }); plain = "ok"; } catch (e) { plain = e.code || e.message; } console.log(plain);`);
  const probe = await sh(BUN, ["--use-system-ca", script], {});
  console.log(`bun --use-system-ca alone: ${probe.stdout.trim()}`);

  // The helper as users get it, built for this Mac: login reaches /oauth/register.
  const dist = join(dir, "dist");
  const target = `darwin-${process.arch}`;
  const built = await sh("sh", [join(ROOT, "scripts", "build.sh"), target], { BUN, DIST: dist });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const user = join(dir, "home");
  const env = { ...process.env, HOME: user, WORKSTUB_HOME: join(user, "ws"), WORKSTUB_API: `https://localhost:${server.address().port}` };
  for (const k of ["WORKSTUB_DEV", "WORKSTUB_BIN", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "HTTPS_PROXY", "https_proxy"]) delete env[k];
  const out = await new Promise((done) => {
    const p = spawn(join(dist, `workstub-${target}`), ["login", "--no-browser"], { env, cwd: dir });
    let text = "";
    const end = (reached) => { clearTimeout(t); p.kill(); done({ reached, text }); };
    const t = setTimeout(() => end(false), 30_000);
    const take = (d) => { text += d; if (/Sign in to Workstub in your browser/.test(text)) end(true); };
    p.stdout.on("data", take); p.stderr.on("data", take);
    p.on("close", () => end(false));
  });
  assert.ok(out.reached, out.text);
});
