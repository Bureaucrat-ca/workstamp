// Keys, kept in <home>/keys.json and never sent anywhere:
//   record key: encrypts session records (and, if kept, chats) before they leave the computer.
//     Each computer has its own, made at its first sync; its recovery code brings it back after
//     a reinstall (workstub key --use). Only that computer reads what it encrypted; Workstub can't.
//   device key: an Ed25519 pair made on each computer; it signs what that computer uploads, so
//     every entry shows which computer recorded it. The public half is registered with the account.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from "node:crypto";
import { join } from "node:path";
import { home, readJson, writeSecret, writeSecretText, canonical } from "./store.mjs";

const path = () => join(home(), "keys.json");
export const keys = () => readJson(path(), {});
const save = (k) => writeSecret(path(), k);

// Crockford base32: no I, L, O or U, so a code read aloud or retyped survives.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function toCode(buf) {
  let bits = "", out = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5) out += ALPHABET[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out.match(/.{1,4}/g).join("-");
}
export function fromCode(code) {
  const clean = String(code).toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (!/^[0-9A-HJKMNP-TV-Z]{52}$/.test(clean)) throw new Error("That recovery code isn't complete: it has 52 letters and digits.");
  let bits = "";
  for (const c of clean) bits += ALPHABET.indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.slice(0, 256).match(/.{8}/g).map((b) => parseInt(b, 2)));
}

// This computer's record key, made now if it has none yet. Returns { key, code, made }.
export function recordKey({ make = false } = {}) {
  const k = keys();
  if (k.record) return { key: Buffer.from(k.record, "base64"), code: toCode(Buffer.from(k.record, "base64")), made: false };
  if (!make) return null;
  const key = randomBytes(32);
  save({ ...k, record: key.toString("base64") });
  return { key, code: toCode(key), made: true };
}

// Entering a code on a computer not signed in: kept for its first sync. Ends any start-over left
// unfinished here.
export function useRecoveryCode(code) {
  const key = fromCode(code);
  const { reset, ...k } = keys();
  save({ ...k, record: key.toString("base64") });
  return { key };
}

// Changing this computer's record key on the account (lib/sync.mjs: newRecordKey): a new one, or
// the one a recovery code gives (key). The new key waits in keys.json as reset: { key, stage }
// until the job is done, so a crash at any step is finished by running it again with the same key:
//   made:   the new key exists here; the account may or may not have switched to it yet
//   upload: the account switched; this computer uses the new key and sends everything again
export const pendingReset = () => keys().reset || null;
export function startReset(key) {
  const k = keys();
  const given = key?.toString("base64");
  if (given ? k.reset?.key !== given : !k.reset) { k.reset = { key: given || randomBytes(32).toString("base64"), stage: "made" }; save(k); }
  return k.reset;
}
export function takeResetKey() {
  const k = keys();
  save({ ...k, record: k.reset.key, reset: { ...k.reset, stage: "upload" } });
}
// The account refused the change (it answered, so it changed nothing): nothing left to finish.
export function dropReset() {
  const { reset, ...k } = keys();
  if (reset?.stage === "made") save(k);
}
export function endReset() {
  const { reset, ...k } = keys();
  if (reset?.stage === "upload") save(k);
}

// The recovery code in a file only this user can read.
export function writeRecoveryCode(file) {
  const k = recordKey();
  if (!k) throw new Error("No record key yet. It is made the first time this computer syncs (workstub sync).");
  writeSecretText(file, [
    "Workstub: the recovery code for your record key",
    "",
    `  ${k.code}`,
    "",
    "This computer's synced records and chats are encrypted with this key; Workstub doesn't have it.",
    "If Workstub is installed again on this computer, sign in and run: workstub key --use <code>",
    "Keep it private.",
    "",
  ].join("\n"));
  return file;
}

// The fingerprint of a record key: lets the server tell a computer its key isn't the one it used
// without learning the key.
export const fingerprint = (key) => createHash("sha256").update(Buffer.concat([Buffer.from("workstub-key-v1"), key])).digest("hex").slice(0, 16);

// AES-256-GCM: 12-byte IV, 16-byte tag, then the ciphertext.
export function encrypt(key, data) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function decrypt(key, blob) {
  const d = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}

// This computer's id, if it has one yet (device makes it).
export const deviceId = () => keys().device?.id ?? null;

// This computer's signing key. Returns { id, publicKey (base64 raw 32 bytes), privateKey }.
export function device() {
  const k = keys();
  if (!k.device) {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    k.device = {
      id: randomUUID(),
      public: publicKey.export({ format: "jwk" }).x,
      private: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    };
    save(k);
  }
  return { id: k.device.id, publicKey: k.device.public, privateKey: createPrivateKey({ key: Buffer.from(k.device.private, "base64"), format: "der", type: "pkcs8" }) };
}

export const signEntry = (entry, d = device()) => sign(null, Buffer.from(canonical(entry)), d.privateKey).toString("base64url");
export const verifyEntry = (entry, sig, publicKey) =>
  verify(null, Buffer.from(canonical(entry)), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" }), Buffer.from(sig, "base64url"));
