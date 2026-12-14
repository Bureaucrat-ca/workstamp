// Record keys, one per computer (server/records.mjs: checkKey, resetKey). Each computer's uploads
// are checked against its own key's fingerprint; starting over on one computer deletes only what
// it sent. Accounts from before keep their one key for the computers that used it.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { records } from "../server/records.mjs";
import { memoryBlobs, memoryStore } from "../server/fakes.mjs";
import { signEntry } from "../lib/keys.mjs";

const bad = (m) => Object.assign(new Error(m), { status: 400 });
class HttpError extends Error { constructor(status, m) { super(m); this.status = status; } }
const EMAIL = "ines@example.com", h = createHash("sha256").update(EMAIL).digest("hex");
const A = "a".repeat(16), B = "b".repeat(16), C = "c".repeat(16);

function computer(id) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { device: { id, public: publicKey.export({ format: "jwk" }).x }, privateKey };
}
function setup() {
  const store = memoryStore(), blobs = memoryBlobs(), sent = [];
  const rec = records({ store, blobs, mail: async (to, subject, text) => sent.push({ to, subject, text }), now: () => Date.parse("2027-01-01T00:00:00Z"), bad, HttpError, sign: () => "receipt" });
  const upload = (pc, keyfp, sid, data = "x") => {
    const entry = { key: `${sid}|2027-01-01`, session: sid, date: "2027-01-01", recorded: 1 };
    return rec.saveSession(EMAIL, { device: pc.device, keyfp, session: { id: sid, head: "f".repeat(64), count: 1 }, blob: Buffer.from(data).toString("base64"), entries: [{ entry, sig: signEntry(entry, pc) }] });
  };
  const chat = (pc, keyfp, sid) => rec.saveChat(EMAIL, { device: pc.device, keyfp, session: sid, blob: "AAAA" });
  const config = (pc, keyfp) => rec.saveConfig(EMAIL, { device: pc.device, keyfp, config: { updated: "2026-12-31T00:00:00Z" } });
  const keys = () => [...blobs.m.keys()].filter((k) => k.startsWith(`records/${h}/`)).map((k) => k.slice(h.length + 9)).sort();
  return { store, blobs, sent, rec, upload, chat, config, keys };
}

test("each computer has its own key: a second one syncs with its own, and neither is refused", async () => {
  const { rec, upload, chat, config, keys } = setup();
  const desk = computer("desk-0001"), laptop = computer("laptop-0001");
  await config(desk, A);
  await upload(desk, A, "d1");
  await config(laptop, B);
  await upload(laptop, B, "l1");
  await chat(laptop, B, "l1");
  await upload(desk, A, "d2");
  await chat(desk, A, "d1");
  assert.deepEqual(keys(), ["chats/d1", "chats/l1", "d1", "d2", "heads/d1", "heads/d2", "heads/l1", "l1"]);
  // A computer is held to its own key, not another's.
  await assert.rejects(upload(desk, B, "d3"), /record key/);
  await assert.rejects(chat(laptop, A, "l1"), /record key/);
  await assert.rejects(config(laptop, C), /record key/);
  // The account no longer names one key for every computer.
  assert.equal((await rec.getConfig(EMAIL)).keyfp, null);
});

test("starting over on one computer deletes only what it sent; the other computer's records and chats stay", async () => {
  const { rec, upload, chat, keys, sent, store } = setup();
  const desk = computer("desk-0001"), laptop = computer("laptop-0001");
  await upload(desk, A, "d1", "desk record");
  await chat(desk, A, "d1");
  await upload(laptop, B, "l1", "laptop");
  await chat(laptop, B, "l1");
  const bytes = (await store.get(`acct#${h}`)).bytes;

  assert.deepEqual(await rec.resetKey(EMAIL, { device: laptop.device, keyfp: C }), { keyfp: C, deleted: 3 });
  assert.deepEqual(keys(), ["chats/d1", "d1", "heads/d1"]);
  assert.equal((await store.get(`acct#${h}`)).bytes, bytes - "laptop".length - 3, "what it deleted isn't counted any more");
  assert.equal(sent.length, 1, "the owner is emailed");
  assert.doesNotMatch(sent[0].text, /other computers/);
  // The laptop now uploads with its new key; the desk keeps its own.
  await assert.rejects(upload(laptop, B, "l1"), /record key/);
  await upload(laptop, C, "l1");
  await upload(desk, A, "d2");
  // Asking again for the key it has changes nothing.
  assert.deepEqual(await rec.resetKey(EMAIL, { device: laptop.device, keyfp: C }), { keyfp: C, deleted: 0 });
  assert.equal(sent.length, 1);
  assert.ok(keys().includes("l1"));
});

test("a reset cut short between switching the key and deleting is finished by asking again", async () => {
  const { rec, upload, blobs, keys, sent } = setup();
  const laptop = computer("laptop-0001");
  await upload(laptop, B, "l1");
  const remove = blobs.remove;
  blobs.remove = async () => { throw new Error("lost power"); };
  await assert.rejects(rec.resetKey(EMAIL, { device: laptop.device, keyfp: C }), /lost power/);
  await assert.rejects(upload(laptop, B, "l2"), /record key/, "switched before deleting, so no old-key upload slips in");
  blobs.remove = remove;
  assert.deepEqual(await rec.resetKey(EMAIL, { device: laptop.device, keyfp: C }), { keyfp: C, deleted: 2 });
  assert.deepEqual(keys(), []);
  assert.equal(sent.length, 1);
  await assert.rejects(rec.resetKey(EMAIL, { device: laptop.device, keyfp: "nope" }), /fingerprint/);
});

test("a computer not seen before can start with a given key (a reinstall entering its code): nothing to delete", async () => {
  const { rec, upload, sent } = setup();
  const again = computer("desk-0002");
  assert.deepEqual(await rec.resetKey(EMAIL, { device: again.device, keyfp: A }, { fresh: false }), { keyfp: A, deleted: 0 });
  await upload(again, A, "d1");
  assert.equal(sent.length, 0);
  // Changing it later deletes what it sent, so it needs a fresh sign-in.
  await assert.rejects(rec.resetKey(EMAIL, { device: again.device, keyfp: B }, { fresh: false, stale: "Sign in again first." }), /Sign in again/);
});

test("an account from before keeps its one key for the computers that used it; a new computer gets its own", async () => {
  const { rec, store, upload, chat, config, keys, blobs } = setup();
  const desk = computer("desk-0001"), laptop = computer("laptop-0001"), third = computer("third-0001");
  await store.put(`acct#${h}`, { email: EMAIL, devices: { [desk.device.id]: { public: desk.device.public, added: "2026-06-01T00:00:00Z" }, [laptop.device.id]: { public: laptop.device.public, added: "2026-06-01T00:00:00Z" } }, ledger: {}, keyfp: A, oldKeys: [C] }, undefined, { field: "keyfp", expect: null });
  // Both old computers still send with the account's key, as old helpers do.
  await config(desk, A);
  await upload(desk, A, "d1");
  await upload(laptop, A, "l1");
  await chat(desk, A, "d1");
  // Old helpers read the account's key from here and ask for a code when it isn't theirs: it is
  // no longer given, so none of them ask.
  const cfg = await rec.getConfig(EMAIL);
  assert.equal(cfg.keyfp, null);
  assert.deepEqual(cfg.oldKeys, []);
  // A new computer makes its own key.
  await config(third, B);
  await upload(third, B, "t1");
  await assert.rejects(upload(desk, B, "d2"), /record key/, "an old computer is still held to its key");
  // Starting over on the laptop deletes the laptop's session, not the desk's, which shares the key.
  assert.deepEqual(await rec.resetKey(EMAIL, { device: laptop.device, keyfp: C }), { keyfp: C, deleted: 2 });
  assert.deepEqual(keys(), ["chats/d1", "d1", "heads/d1", "heads/t1", "t1"]);
  await upload(desk, A, "d2");
  await upload(laptop, C, "l1");
  // An old helper starting over sends no computer: it is told to update, and nothing is deleted.
  const n = blobs.m.size;
  await assert.rejects(rec.resetKey(EMAIL, { keyfp: B }), /Update the Workstub plugin/);
  assert.equal(blobs.m.size, n);
});

test("an old computer left on a key replaced before (stuck under one key per account) syncs again with it, and is asked to send everything", async () => {
  const { store, config, upload } = setup();
  const laptop = computer("laptop-0001");
  await store.put(`acct#${h}`, { email: EMAIL, devices: { [laptop.device.id]: { public: laptop.device.public, added: "2026-06-01T00:00:00Z" } }, ledger: {}, keyfp: A, oldKeys: [C] });
  assert.equal((await config(laptop, C)).resend, true, "its records were deleted with the old key");
  assert.equal((await config(laptop, C)).resend, undefined, "once");
  await upload(laptop, C, "l1");
});

test("an upload that read the account before a reset can't put the old key back", async () => {
  const { rec, blobs, upload, chat } = setup();
  const laptop = computer("laptop-0001");
  await chat(laptop, B, "s1");
  // The reset lands while the upload is between reading the account and saving it.
  const put = blobs.put;
  blobs.put = async (k, d) => { blobs.put = put; await rec.resetKey(EMAIL, { device: laptop.device, keyfp: C }); return put(k, d); };
  await assert.rejects(chat(laptop, B, "s2"), /just changed/);
  await assert.rejects(chat(laptop, B, "s2"), /record key/);
  await chat(laptop, C, "s2");
  await upload(laptop, C, "s3");
});
