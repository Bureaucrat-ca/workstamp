// The account's side of starting over with a new record key (server/records.mjs: resetKey):
// repeatable, so a run cut short is finished by asking again.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { records } from "../server/records.mjs";
import { memoryBlobs, memoryStore } from "../server/fakes.mjs";

const bad = (m) => Object.assign(new Error(m), { status: 400 });
const EMAIL = "ines@example.com", h = createHash("sha256").update(EMAIL).digest("hex");

test("a reset cut short between switching the key and deleting is finished by asking again; asking for the current key changes nothing", async () => {
  const store = memoryStore(), blobs = memoryBlobs(), sent = [];
  const rec = records({ store, blobs, mail: async (to, subject, text) => sent.push({ to, subject, text }), now: () => Date.parse("2027-01-01T00:00:00Z"), bad });
  await store.put(`acct#${h}`, { email: EMAIL, devices: {}, ledger: {}, keyfp: "a".repeat(16) });
  await blobs.put("records/someone-else/s1", Buffer.from("theirs"));
  await blobs.put(`records/${h}/s1`, Buffer.from("old"));
  await blobs.put(`records/${h}/chats/s1`, Buffer.from("old"));

  const removeAll = blobs.removeAll;
  blobs.removeAll = async () => { throw new Error("lost power"); };
  await assert.rejects(rec.resetKey(EMAIL, { keyfp: "b".repeat(16) }), /lost power/);
  assert.equal((await rec.getConfig(EMAIL)).keyfp, "b".repeat(16), "switched before deleting, so no old-key upload slips in");
  assert.equal(blobs.m.size, 3);

  blobs.removeAll = removeAll;
  assert.deepEqual(await rec.resetKey(EMAIL, { keyfp: "b".repeat(16) }), { keyfp: "b".repeat(16), deleted: 2 });
  assert.deepEqual([...blobs.m.keys()], ["records/someone-else/s1"], "only this account's");
  assert.deepEqual((await rec.getConfig(EMAIL)).oldKeys, ["a".repeat(16)]);

  assert.equal(sent.length, 1, "the owner is emailed once, when the key changed");
  assert.equal(sent[0].to, EMAIL);
  assert.match(sent[0].text, /2027-01-01 00:00 UTC/);
  assert.match(sent[0].text, /If this wasn't you, sign in .* contact support/);

  await blobs.put(`records/${h}/s1`, Buffer.from("new"));
  assert.deepEqual(await rec.resetKey(EMAIL, { keyfp: "b".repeat(16) }), { keyfp: "b".repeat(16), deleted: 0 });
  assert.equal(blobs.m.size, 2, "what was sent with the new key stays");
  await assert.rejects(rec.saveChat(EMAIL, { device: { id: "dev-00001", public: "x".repeat(43) }, keyfp: "a".repeat(16), session: "s1", blob: "AA==" }), /new record key/);
  await assert.rejects(rec.resetKey(EMAIL, { keyfp: "nope" }), /fingerprint/);
});

test("an upload that read the account before a reset can't put the old key back", async () => {
  const store = memoryStore(), blobs = memoryBlobs();
  const rec = records({ store, blobs, mail: async () => {}, now: () => Date.parse("2027-01-01T00:00:00Z"), bad });
  const device = { id: "dev-00001", public: "x".repeat(43) };
  await rec.saveChat(EMAIL, { device, keyfp: "a".repeat(16), session: "s1", blob: "AA==" });
  // The reset lands while the upload is between reading the account and saving it.
  const put = blobs.put;
  blobs.put = async (k, d) => { blobs.put = put; await rec.resetKey(EMAIL, { keyfp: "b".repeat(16) }); return put(k, d); };
  await assert.rejects(rec.saveChat(EMAIL, { device, keyfp: "a".repeat(16), session: "s2", blob: "AA==" }), /record key just changed/);
  assert.equal((await rec.getConfig(EMAIL)).keyfp, "b".repeat(16));
  await assert.rejects(rec.saveChat(EMAIL, { device, keyfp: "a".repeat(16), session: "s2", blob: "AA==" }), /new record key/);
  await rec.saveChat(EMAIL, { device, keyfp: "b".repeat(16), session: "s2", blob: "AA==" });
});
