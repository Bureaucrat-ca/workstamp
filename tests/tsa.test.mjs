// Independent timestamps (RFC 3161): tokens DigiCert and Sectigo really issued are checked the
// way workstamp.dev/verify checks them. The tokens in tests/fixtures stamp sha256("hello workstamp").
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkToken, request, timestamp } from "../site/tsa.js";
import { checkSeal, seal, sealLine } from "../site/seal.js";

const hash = createHash("sha256").update("hello workstamp").digest();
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
  assert.match((await checkToken(t, hash, {})).problem, /isn't one Workstamp trusts/);
  assert.match((await checkToken(new Uint8Array([1, 2, 3]), hash)).problem, /unreadable/);
});

test("a document whose timestamp doesn't match it says so, and its Workstamp signature still stands", async () => {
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

// Needs the network: WORKSTAMP_LIVE=1 npm test
test("live: an authority stamps a document and the stamp checks out", { skip: !process.env.WORKSTAMP_LIVE }, async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
  const file = Buffer.from(`%PDF-1.4\n%${sealLine({ doc: "invoice", lines: [] })}\n%%EOF\n`, "latin1");
  const r = await checkSeal(await seal(file, (m) => sign(null, m, privateKey).toString("base64url"), (h) => timestamp(h)), pub);
  assert.equal(r.status, "valid");
  assert.equal(r.timestamp.ok, true, r.timestamp.problem);
});
