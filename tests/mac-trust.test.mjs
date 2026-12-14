// On a real Mac (CI's macOS job, WORKSTUB_MAC_TRUST_TEST=1, with sudo): a certificate authority
// trusted in the System keychain, as a VPN like Cloudflare WARP installs one, and a server whose
// certificate it signed. The helper's fetch (bun, --use-system-ca, lib/net.mjs) must reach it.
// Changes the System keychain, so it never runs elsewhere; the authority is removed after.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./recorders.mjs";

const run = process.platform === "darwin" && process.env.WORKSTUB_MAC_TRUST_TEST === "1";
const BUN = process.env.BUN || "bun";

test("behind a VPN whose authority the Mac trusts, the helper still connects", { skip: !run && "only on CI's Mac", timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-mactrust-"));
  const ca = join(dir, "ca.pem");
  writeFileSync(join(dir, "ca.cnf"), "[req]\ndistinguished_name=dn\n[dn]\n[v3_ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n");
  writeFileSync(join(dir, "leaf.ext"), "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n");
  const ssl = (...a) => execFileSync("openssl", a, { cwd: dir, stdio: "pipe", timeout: 60_000 });
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Workstub Test VPN CA", "-config", "ca.cnf", "-extensions", "v3_ca");
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "s.key", "-out", "s.csr", "-subj", "/CN=localhost");
  ssl("x509", "-req", "-in", "s.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "s.pem", "-days", "2", "-extfile", "leaf.ext");
  // Changing admin trust settings asks for a password in a window; CI has nobody to answer it.
  const sudo = (...a) => execFileSync("sudo", ["-n", ...a], { stdio: "pipe", timeout: 60_000 });
  sudo("security", "authorizationdb", "write", "com.apple.trust-settings.admin", "allow");
  sudo("security", "add-trusted-cert", "-d", "-r", "trustRoot", "-k", "/Library/Keychains/System.keychain", ca);
  after(() => { for (const a of [["remove-trusted-cert", "-d", ca], ["delete-certificate", "-c", "Workstub Test VPN CA", "/Library/Keychains/System.keychain"]]) spawnSync("sudo", ["-n", "security", ...a], { timeout: 60_000 }); rmSync(dir, { recursive: true, force: true }); });

  const server = createServer({ key: readFileSync(join(dir, "s.key")), cert: readFileSync(join(dir, "s.pem")) }, (q, r) => r.end('{"ok":true}'));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  after(() => server.close());
  const url = `https://localhost:${server.address().port}/api/config`;
  const script = join(dir, "probe.mjs");
  writeFileSync(script, `import { netFetch } from ${JSON.stringify(join(ROOT, "lib", "net.mjs"))};
let plain; try { await fetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(30_000) }); plain = "ok"; } catch (e) { plain = e.code || e.message; }
const r = await netFetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(30_000) }); console.log(JSON.stringify({ plain, body: await r.json() }));`);
  // Not spawnSync: the server is in this process and must keep answering.
  const out = await new Promise((ok) => execFile(BUN, ["--use-system-ca", script], { encoding: "utf8", timeout: 90_000 }, (e, stdout, stderr) => ok({ status: e ? e.code ?? 1 : 0, stdout, stderr })));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const res = JSON.parse(out.stdout.trim().split("\n").at(-1));
  console.log(`bun --use-system-ca alone: ${res.plain}`); // what lib/net.mjs makes up for
  assert.deepEqual(res.body, { ok: true });
});
