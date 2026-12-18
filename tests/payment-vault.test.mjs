// Payment details kept encrypted on the account (server/payment.mjs), on top of the database's own
// encryption: envelope encryption, one data key per write (AWS KMS GenerateDataKey in production,
// a local key provider here behind the same interface), AES-256-GCM per value, the account as the
// encryption context. Opened only to make or preview a document. All values are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { localKeys, openValue, paymentBook, sealValue } from "../server/payment.mjs";
import { kmsKeys } from "../server/outside.mjs";

const EFT = { type: "eft", country: "CA", institution: "999", transit: "12345", account: "1234567053", holder: "Jordan Sample" };
const SECRETS = ["1234567053", "Jordan Sample", "12345"];

// A book on one account's payment details, in memory, counting the key provider's calls.
function book({ keys = localKeys(), account = "acct-1", now = () => Date.parse("2026-12-14T15:04:00Z") } = {}) {
  const calls = { generate: 0, unwrap: 0 };
  const counted = { generate: async (c) => { calls.generate++; return keys.generate(c); }, unwrap: async (w, c) => { calls.unwrap++; return keys.unwrap(w, c); } };
  const box = { payment: null }, notes = [];
  const b = paymentBook({ keys: counted, account, read: async () => box.payment, write: async (p) => { box.payment = structuredClone(p); }, home: async () => "CA", now, notify: async (lines) => { notes.push(lines); } });
  return { b, box, calls, notes, keys };
}

test("a value sealed and opened again; the wrong account (encryption context) can't open it", async () => {
  const keys = localKeys();
  const { plaintext, wrapped } = await keys.generate({ account: "acct-1" });
  const v = sealValue(plaintext, "acct-1|pm_1|account", "1234567053");
  assert.ok(!v.includes("1234567053"));
  assert.equal(openValue(Buffer.from(await keys.unwrap(wrapped, { account: "acct-1" })), "acct-1|pm_1|account", v), "1234567053");
  await assert.rejects(keys.unwrap(wrapped, { account: "acct-2" }), "the data key opens only with its account as context");
  assert.throws(() => openValue(plaintext, "acct-1|pm_1|holder", v), "a value moved to another field doesn't open");
  assert.throws(() => openValue(plaintext, "acct-2|pm_1|account", v), "nor in another account");
  await assert.rejects(localKeys().unwrap(wrapped, { account: "acct-1" }), "another master key can't open it");
});

test("the round trip: added, kept encrypted (no value readable in what is stored), opened for the invoice in full", async () => {
  const { b, box } = book();
  const m = await b.add(EFT);
  assert.deepEqual({ ...m, id: "x", added: "x", changed: "x" }, { id: "x", type: "eft", country: "CA", institution: "•••", transit: "•••", account: "•••053", holder: "•••ple", added: "x", changed: "x" });
  const stored = JSON.stringify(box.payment);
  // A value in the clear stands apart (in quotes, or as a JSON number); inside random ciphertext a
  // short one like "12345" can turn up by chance (CI run 2bf1768), so only whole values count.
  const clearIn = (text, s) => new RegExp(`(?<![A-Za-z0-9+/=_-])${s}(?![A-Za-z0-9+/=_-])`).test(text);
  assert.ok(clearIn('{"transit":"12345"}', "12345") && clearIn('{"holder":"Jordan Sample"}', "Jordan Sample"), "a value in the clear is found");
  for (const s of SECRETS) assert.ok(!clearIn(stored, s), `stored without ${s}`);
  await b.choose("Alderbrook", [m.id]);
  const [open] = await b.open("Alderbrook");
  assert.deepEqual({ ...open, id: "x" }, { id: "x", ...EFT });
  assert.deepEqual(await b.open("Nobody"), [], "a client with nothing chosen: nothing opened");
});

test("another account's key provider context can't open this account's details", async () => {
  const keys = localKeys();
  const one = book({ keys, account: "acct-1" });
  const m = await one.b.add(EFT);
  await one.b.choose("A", [m.id]);
  const other = paymentBook({ keys, account: "acct-2", read: async () => one.box.payment, write: async () => {}, home: async () => "CA", now: Date.now, notify: async () => {} });
  await assert.rejects(other.open("A"));
});

test("one data key per write (GenerateDataKey once), none when nothing new is sealed; nothing opened but for a document", async () => {
  const { b, box, calls } = book();
  const m = await b.add(EFT);
  assert.deepEqual(calls, { generate: 1, unwrap: 0 });
  await b.change(m.id, { holder: "Jordan Other", account: "•••053" });
  assert.deepEqual(calls, { generate: 2, unwrap: 0 }, "a change seals its new values with a new key, and keeps the others as they are");
  await b.change(m.id, { label: "Main" });
  await b.list();
  assert.deepEqual(calls, { generate: 2, unwrap: 0 }, "a label: nothing sealed");
  assert.equal(Object.keys(box.payment.keys).length, 2, "both keys still in use");
  await b.choose("A", [m.id]);
  const [open] = await b.open("A");
  assert.equal(open.account, "1234567053", "kept from the first write");
  assert.equal(open.holder, "Jordan Other", "sealed by the second");
  assert.equal(calls.unwrap, 2, "each key opened once, for the document");
  await b.change(m.id, { account: "7654321099", holder: "Jordan Third", institution: "888", transit: "54321" });
  assert.equal(Object.keys(box.payment.keys).length, 1, "keys no value uses any more are dropped");
  await b.remove(m.id);
  assert.deepEqual(box.payment.keys, {});
  assert.equal(calls.generate, 3);
});

test("several methods, each client its own choice; removing a method removes it from every client's", async () => {
  const { b } = book();
  const eft = await b.add(EFT);
  const link = await b.add({ type: "link", url: "https://buy.stripe.com/test_0" });
  await b.choose("A", [link.id, eft.id]);
  await b.choose("B", [link.id]);
  assert.deepEqual((await b.open("A")).map((m) => m.type), ["eft", "link"], "in the account's order");
  assert.deepEqual(await b.chosen("A"), [link.id, eft.id]);
  await assert.rejects(b.choose("A", ["pm_nope"]), /no such payment method/);
  await b.remove(eft.id);
  assert.deepEqual(await b.chosen("A"), [link.id]);
  await b.choose("B", null);
  assert.deepEqual(await b.chosen("B"), []);
  assert.deepEqual((await b.list()).methods.map((m) => m.type), ["link"]);
});

test("every change is told to the owner: what changed, by kind and masked value, never the value", async () => {
  const { b, notes } = book();
  const m = await b.add(EFT);
  await b.change(m.id, { account: "7654321099" });
  await b.change(m.id, { label: "Main" });
  await b.remove(m.id);
  assert.deepEqual(notes, [
    ["Added: Direct deposit (EFT) •••053"],
    ["Changed: Direct deposit (EFT) •••099 (was Direct deposit (EFT) •••053)"],
    ["Changed: Direct deposit (EFT) (Main) •••099 (was Direct deposit (EFT) •••099)"],
    ["Removed: Direct deposit (EFT) (Main) •••099"],
  ]);
  for (const s of [...SECRETS, "7654321099"]) assert.ok(!JSON.stringify(notes).includes(s));
});

test("at most 10 methods; an unknown one can't be changed or removed", async () => {
  const { b } = book();
  for (let i = 0; i < 10; i++) await b.add({ type: "other", text: `Cheque ${i}` });
  await assert.rejects(b.add({ type: "other", text: "one more" }), /at most 10/);
  await assert.rejects(b.change("pm_nope", { label: "x" }), /no such payment method/);
  await assert.rejects(b.remove("pm_nope"), /no such payment method/);
});

test("AWS KMS: a data key generated with the account as context, opened with it, for the configured key", async () => {
  const sent = [];
  class GenerateDataKeyCommand { constructor(p) { this.p = p; this.kind = "generate"; } }
  class DecryptCommand { constructor(p) { this.p = p; this.kind = "decrypt"; } }
  const plaintext = Buffer.alloc(32, 7), blob = Buffer.from("wrapped-by-kms");
  class KMSClient { async send(c) { sent.push([c.kind, c.p]); return c.kind === "generate" ? { Plaintext: plaintext, CiphertextBlob: blob } : { Plaintext: plaintext }; } }
  const keys = await kmsKeys("arn:aws:kms:ca-central-1:000000000000:alias/workstub-payment", { KMSClient, GenerateDataKeyCommand, DecryptCommand });
  const g = await keys.generate({ account: "acct-1" });
  assert.equal(g.wrapped, blob.toString("base64"));
  assert.deepEqual(await keys.unwrap(g.wrapped, { account: "acct-1" }), plaintext);
  assert.deepEqual(sent, [
    ["generate", { KeyId: "arn:aws:kms:ca-central-1:000000000000:alias/workstub-payment", KeySpec: "AES_256", EncryptionContext: { account: "acct-1" } }],
    ["decrypt", { KeyId: "arn:aws:kms:ca-central-1:000000000000:alias/workstub-payment", CiphertextBlob: blob, EncryptionContext: { account: "acct-1" } }],
  ]);
  await assert.rejects(kmsKeys("", { KMSClient, GenerateDataKeyCommand, DecryptCommand }), /WORKSTUB_PAYMENT_KEY/);
});
