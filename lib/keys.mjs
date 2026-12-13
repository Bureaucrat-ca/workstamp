// Keys, kept in ~/.workstamp/keys.json and never sent anywhere:
//   record key: encrypts session records (and, if kept, chats) before they leave the computer.
//     One per account, the same on every computer: made on the first one, shown once as a
//     recovery code, entered on the others. Workstamp can't read what it encrypts.
//   device key: an Ed25519 pair made on each computer; it signs what that computer uploads, so
//     every entry shows which computer recorded it. The public half is registered with the account.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from "node:crypto";
import { join } from "node:path";
import { home, readJson, writeJson, canonical } from "./store.mjs";

const path = () => join(home(), "keys.json");
export const keys = () => readJson(path(), {});
const save = (k) => writeJson(path(), k);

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

// The record key, made now if this is the first computer. Returns { key, code, made }.
export function recordKey({ make = false } = {}) {
  const k = keys();
  if (k.record) return { key: Buffer.from(k.record, "base64"), code: toCode(Buffer.from(k.record, "base64")), made: false };
  if (!make) return null;
  const key = randomBytes(32);
  save({ ...k, record: key.toString("base64") });
  return { key, code: toCode(key), made: true };
}

export function useRecoveryCode(code) {
  const key = fromCode(code);
  save({ ...keys(), record: key.toString("base64") });
  return key;
}

// The fingerprint of a record key: lets the server tell a computer it has the wrong code
// without learning the key.
export const fingerprint = (key) => createHash("sha256").update(Buffer.concat([Buffer.from("workstamp-key-v1"), key])).digest("hex").slice(0, 16);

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
