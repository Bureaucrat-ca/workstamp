// lib/net.mjs: behind a VPN or proxy that inspects secure connections, the helper tries again with
// the certificate authorities the Mac's keychains trust, and only those macOS itself trusts.
import "./tmp.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { isCertError, keychainAuthorities, netFetch, resetAuthorities } from "../lib/net.mjs";

// Two made-up certificate authorities and a server certificate (not an authority).
const dir = mkdtempSync(join(tmpdir(), "ws-net-"));
const ssl = (...a) => execFileSync("openssl", a, { cwd: dir, stdio: "ignore" });
for (const n of ["trusted", "distrusted"]) ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${n}.key`, "-out", `${n}.pem`, "-days", "2", "-subj", `/CN=${n} CA`, "-addext", "basicConstraints=critical,CA:TRUE");
ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.pem", "-days", "2", "-subj", "/CN=example.com", "-addext", "basicConstraints=critical,CA:FALSE");
const pems = Object.fromEntries(["trusted", "distrusted", "leaf"].map((n) => [n, readFileSync(join(dir, `${n}.pem`), "utf8").trim()]));
const pem = (n) => pems[n];
rmSync(dir, { recursive: true, force: true });

const certError = () => Object.assign(new TypeError("fetch failed"), { code: "UNABLE_TO_GET_ISSUER_CERT_LOCALLY" });

test("the keychains' authorities that macOS trusts; not other certificates, not ones it distrusts, not the usual roots again", () => {
  const calls = [];
  const run = (cmd, args) => {
    calls.push(args[0]);
    if (args[0] === "find-certificate") return args[3].includes("System") ? `${pem("trusted")}\n${pem("leaf")}\n${tls.rootCertificates[0]}\n` : `${pem("distrusted")}\n${pem("trusted")}\n`;
    if (readFileSync(args[2], "utf8").includes(pem("distrusted"))) throw new Error("not trusted");
    return "";
  };
  assert.deepEqual(keychainAuthorities({ run, keychains: ["/Library/Keychains/System.keychain", "/Users/u/Library/Keychains/login.keychain-db"] }), [pem("trusted")]);
  assert.equal(calls.filter((c) => c === "verify-cert").length, 2, "each authority checked once");
  assert.deepEqual(keychainAuthorities({ run: () => { throw new Error("no security"); }, keychains: ["x"] }), [], "no keychains: nothing");
});

test("a certificate failure on a Mac: once more with the trusted authorities next to the usual roots", async () => {
  resetAuthorities();
  const seen = [];
  const fetchFn = async (url, opts) => { seen.push(opts.tls?.ca); if (!opts.tls) throw certError(); return { ok: true }; };
  let read = 0;
  const authorities = () => { read++; return [pem("trusted")]; };
  const mac = { fetchFn, authorities, platform: "darwin", bun: true };
  assert.deepEqual(await netFetch("https://workstub.dev/api/config", { method: "GET" }, mac), { ok: true });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].length, tls.rootCertificates.length + 1);
  assert.equal(seen[1].at(-1), pem("trusted"));
  await netFetch("https://workstub.dev/api/config", {}, mac);
  assert.equal(read, 1, "the keychains are read once per run");
});

test("anything else fails as before: other errors, other systems, node, no extra authorities", async () => {
  const fails = (e) => async () => { throw e; };
  const offline = Object.assign(new TypeError("fetch failed"), { code: "ECONNREFUSED" });
  for (const [why, opts, err] of [
    ["not a certificate error", { platform: "darwin", bun: true }, offline],
    ["not a Mac", { platform: "linux", bun: true }, certError()],
    ["node, not bun", { platform: "darwin", bun: false }, certError()],
  ]) {
    resetAuthorities();
    await assert.rejects(netFetch("https://x", {}, { ...opts, fetchFn: fails(err), authorities: () => assert.fail(why) }), err, why);
  }
  resetAuthorities();
  const e = certError();
  await assert.rejects(netFetch("https://x", {}, { platform: "darwin", bun: true, fetchFn: fails(e), authorities: () => [] }), e);
  assert.ok(isCertError(e) && !isCertError(offline));
});
