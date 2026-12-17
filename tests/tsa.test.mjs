// Independent timestamps (RFC 3161): tokens DigiCert and Sectigo really issued are checked the
// way workstub.dev/verify checks them. The tokens in tests/fixtures stamp sha256("hello workstub").
import "./tmp.mjs";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkToken, request, timestamp } from "../site/tsa.js";
import { checkSeal, seal, sealLine } from "../site/seal.js";

const hash = createHash("sha256").update("hello workstub").digest();
const fixture = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}.tst`, import.meta.url)));

test("real DigiCert and Sectigo timestamps check out, chained to roots from the trust store", async () => {
  for (const [name, who] of [["digicert", /DigiCert/], ["sectigo", /Sectigo/]]) {
    const r = await checkToken(fixture(name), hash);
    assert.equal(r.ok, true, `${name}: ${r.problem}`);
    assert.match(r.authority, who);
    assert.match(r.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/);
  }
});

test("a timestamp for something else, an edited one, or one from an authority we don't trust fails", async () => {
  const t = fixture("digicert");
  assert.match((await checkToken(t, createHash("sha256").update("other").digest())).problem, /something else/);
  const sig = Uint8Array.from(t); sig[sig.length - 100] ^= 1;
  assert.equal((await checkToken(sig, hash)).ok, false);
  const time = Uint8Array.from(t); const at = Buffer.from(time).indexOf("20", 60); time[at + 3] ^= 1;
  assert.equal((await checkToken(time, hash)).ok, false);
  assert.match((await checkToken(t, hash, {})).problem, /isn't one Workstub trusts/);
  assert.match((await checkToken(new Uint8Array([1, 2, 3]), hash)).problem, /unreadable/);
});

test("a document whose timestamp doesn't match it says so, and its Workstub signature still stands", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
  const file = Buffer.from(`%PDF-1.4\n%${sealLine({ doc: "invoice", lines: [] })}\n%%EOF\n`, "latin1");
  const signed = await seal(file, (m) => sign(null, m, privateKey).toString("base64url"), async () => fixture("digicert"));
  const r = await checkSeal(signed, pub);
  assert.equal(r.status, "valid");
  assert.equal(r.timestamp.ok, false);
  const none = await checkSeal(await seal(file, (m) => sign(null, m, privateKey).toString("base64url")), pub);
  assert.equal(none.status, "valid");
  assert.equal(none.timestamp, null);
});

test("requests are well formed DER asking for SHA-256 and the authority's certificates", () => {
  const q = request(hash);
  assert.equal(q[0], 0x30);
  assert.ok(Buffer.from(q).includes(hash));
  assert.deepEqual([...q.subarray(-3)], [0x01, 0x01, 0xff]);
});

// Needs the network: WORKSTUB_LIVE=1 npm test
test("live: an authority stamps a document and the stamp checks out", { skip: !process.env.WORKSTUB_LIVE }, async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
  const file = Buffer.from(`%PDF-1.4\n%${sealLine({ doc: "invoice", lines: [] })}\n%%EOF\n`, "latin1");
  const r = await checkSeal(await seal(file, (m) => sign(null, m, privateKey).toString("base64url"), (h) => timestamp(h)), pub);
  assert.equal(r.status, "valid");
  assert.equal(r.timestamp.ok, true, r.timestamp.problem);
});

// Audit M6: a token signed with a certificate that isn't a timestamping one (a website's, under
// a trusted root), or used outside its validity, or not issued by a pinned timestamping CA,
// must not check out. The chains are made here with openssl; the CA is pinned like DigiCert's.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicKey } from "node:crypto";
import { INTERMEDIATES } from "../site/tsa.js";
const haveOpenssl = (() => { try { execFileSync("openssl", ["version"]); return true; } catch { return false; } })();

test("only a timestamping certificate from a pinned timestamping CA, valid at the stamp's time, counts", { skip: !haveOpenssl }, async () => {
  const d = mkdtempSync(join(tmpdir(), "ws-tsa-"));
  try {
    const ssl = (...a) => execFileSync("openssl", a, { cwd: d, stdio: ["ignore", "pipe", "pipe"] });
    const ext = (name, text) => writeFileSync(join(d, name), text);
    ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-subj", "/CN=Fake TSA CA", "-days", "3650", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign");
    ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "notca.key", "-out", "notca.pem", "-subj", "/CN=Not a CA", "-days", "3650", "-addext", "basicConstraints=critical,CA:FALSE");
    const leaf = (name, extText, issuer = "ca") => {
      ext(`${name}.ext`, extText);
      ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.csr`, "-subj", `/CN=${name}`);
      ssl("x509", "-req", "-in", `${name}.csr`, "-CA", `${issuer}.pem`, "-CAkey", `${issuer}.key`, "-CAcreateserial", "-out", `${name}.pem`, "-days", "30", "-extfile", `${name}.ext`);
    };
    leaf("tsa", "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=critical,timeStamping\n");
    leaf("website", "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n");
    leaf("softeku", "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=timeStamping\n");
    leaf("undernotca", "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=critical,timeStamping\n", "notca");
    const len = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
    const der = (tag, ...p) => { const b = p.flatMap((x) => [...x]); return Buffer.from([tag, ...len(b.length), ...b]); };
    const alg = der(0x30, Buffer.from([0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01]), Buffer.from([0x05, 0x00]));
    const stamp = (name, genTime, issuer = "ca") => {
      writeFileSync(join(d, "tst.der"), der(0x30, Buffer.from([2, 1, 1]), Buffer.from([0x06, 0x03, 0x2a, 0x03, 0x04]), der(0x30, alg, der(0x04, hash)), Buffer.from([2, 1, 7]), der(0x18, Buffer.from(genTime))));
      ssl("cms", "-sign", "-binary", "-nodetach", "-outform", "DER", "-econtent_type", "1.2.840.113549.1.9.16.1.4", "-md", "sha256", "-in", "tst.der", "-signer", `${name}.pem`, "-inkey", `${name}.key`, "-certfile", `${issuer}.pem`, "-out", "token.der");
      return new Uint8Array(readFileSync(join(d, "token.der")));
    };
    const spki = (f) => createPublicKey(readFileSync(join(d, f))).export({ type: "spki", format: "der" }).toString("base64");
    const pins = { "Fake TSA CA": spki("ca.pem"), "Not a CA": spki("notca.pem") };
    const now = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z";
    assert.equal((await checkToken(stamp("tsa", now), hash, pins)).ok, true);
    assert.match((await checkToken(stamp("website", now), hash, pins)).problem, /timestamping certificate/, "a website's certificate");
    assert.match((await checkToken(stamp("softeku", now), hash, pins)).problem, /timestamping certificate/, "timeStamping must be critical");
    assert.match((await checkToken(stamp("tsa", "20200101000000Z"), hash, pins)).problem, /wasn't valid at its time/, "back-dated");
    assert.match((await checkToken(stamp("undernotca", now, "notca"), hash, pins)).problem, /isn't a valid CA/);
    assert.match((await checkToken(stamp("tsa", now), hash)).problem, /isn't one Workstub trusts/, "not issued by DigiCert's or Sectigo's CA");
    // The audit's forgery: a website's certificate whose chain reaches a pinned root.
    assert.match((await checkToken(stamp("website", now), hash, { root: spki("ca.pem") })).problem, /timestamping certificate/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("the pinned CAs are DigiCert's and Sectigo's timestamping CAs", () => {
  assert.deepEqual(Object.keys(INTERMEDIATES).sort(), ["DigiCert Trusted G4 RSA4096 SHA256 TimeStamping CA", "DigiCert Trusted G4 TimeStamping RSA4096 SHA256 2025 CA1", "Sectigo Public Time Stamping CA R36", "Sectigo Public Time Stamping CA R41"]);
});

test("new documents tie the timestamp to Workstub's signature: swapping it in or out shows as changed; older ones still check out, unbound", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
  const signer = (m) => sign(null, m, privateKey).toString("base64url");
  const file = Buffer.from(`%PDF-1.4\n%${sealLine({ doc: "invoice", lines: [] })}\n%%EOF\n`, "latin1");
  assert.match(file.toString("latin1"), /WORKSTUB-PROOF-2 /);
  const stamped = Buffer.from(await seal(file, signer, async () => fixture("digicert")));
  const r = await checkSeal(stamped, pub);
  assert.equal(r.status, "valid");
  assert.equal(r.bound, true);
  // Another token in its place (any token, even a genuine one), or none: the signature fails.
  const at = stamped.indexOf(Buffer.from(Buffer.from(fixture("digicert")).toString("base64url").slice(0, 40)));
  const swapped = Buffer.from(stamped); swapped.write(Buffer.from(fixture("sectigo")).toString("base64url").padEnd(12288, "."), at, "latin1");
  assert.equal((await checkSeal(swapped, pub)).status, "changed");
  const removed = Buffer.from(stamped); removed.write(".".repeat(12288), at, "latin1");
  assert.equal((await checkSeal(removed, pub)).status, "changed");
  // A document from before (PROOF-1): its signature covers the message alone.
  const old = Buffer.from(file.toString("latin1").replace("WORKSTUB-PROOF-2 ", "WORKSTUB-PROOF-1 "), "latin1");
  const oldSigned = Buffer.from(old);
  const { findSeal } = await import("../site/seal.js");
  const s = findSeal(old);
  const blank = Buffer.from(old);
  const msg = Buffer.from(`WORKSTUB-PROOF-1.${s.body}.${createHash("sha256").update(blank).digest("hex")}`);
  oldSigned.write(signer(msg), s.at, "latin1");
  const o = await checkSeal(oldSigned, pub);
  assert.equal(o.status, "valid");
  assert.equal(o.bound, false);
});

test("documents name the key that signed them; a key added later doesn't stop older documents checking out", async () => {
  const keys = [generateKeyPairSync("ed25519"), generateKeyPairSync("ed25519")];
  const raw = (k) => k.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
  const make = async (kid, k) => seal(Buffer.from(`%PDF-1.4\n%${sealLine({ doc: "invoice", lines: [] }, kid)}\n%%EOF\n`, "latin1"), (m) => sign(null, m, k.privateKey).toString("base64url"));
  const ring = { p1: raw(keys[0]), p2: raw(keys[1]) };
  assert.equal((await checkSeal(await make("p1", keys[0]), ring)).status, "valid");
  assert.equal((await checkSeal(await make("p2", keys[1]), ring)).status, "valid");
  assert.equal((await checkSeal(await make("p2", keys[0]), ring)).status, "changed", "signed by another key than it names");
});
