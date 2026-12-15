import { checkToken } from "./tsa.js";

// The proof inside a Workstub Professional document (timesheet or invoice; work reports made before too).
// Runs in the browser (workstub.dev/verify) and in Node (the server and `workstub verify`).
//
// A document carries one line of ASCII, invisible to readers of the file:
//   WORKSTUB-PROOF-2 <body> <stamp> <sig>       (documents made before 2026-12-14: -PROOF-1)
// body: base64url of the JSON proof (what Workstub vouches for: each line's date, session,
//   hours, and when Workstub received the session's record).
// The message: "WORKSTUB-PROOF-1.<body>.<sha256 of the whole file with stamp and sig as dots>",
//   so it covers every byte of the file: change anything and nothing verifies.
// stamp: an RFC 3161 timestamp of sha256(message) from an independent authority (site/tsa.js),
//   base64url, padded with dots to 12288 characters; all dots if no authority answered.
// sig: 86 base64url characters, Workstub's Ed25519 signature. PROOF-2: of the message followed by
//   sha256 of the timestamp token (of nothing when there is none), made after stamping, so the
//   timestamp is Workstub's choice too and can't be swapped for another. PROOF-1 (older
//   documents): of the message alone; their timestamp is checked, but isn't tied to the signature.
// The body's kid names Workstub's key that signed (PROOF_KEYS); none means "p1".
// PDF: the line is a comment after the header. XLSX: an extra field of the zip's first local
// header (lib/xlsx.mjs); older timesheets have it as the zip's comment.

export const MARK = "WORKSTUB-PROOF-2";
const MARKS = ["WORKSTUB-PROOF-1", MARK];
export const SIG_LEN = 86;
export const STAMP_LEN = 12288;
export const PLACEHOLDER = ".".repeat(SIG_LEN);
const STAMP_BLANK = ".".repeat(STAMP_LEN);
export const PUBLIC_KEY = "FeWte-X2w9Q9SQHHR9vE0P6PyTs2HScGTG4oEd-dKJ0";
// Workstub's document keys by id (docs/keys.md). A new key gets a new id here and in PROOF_KID;
// old ids stay, so every document made with them still checks out.
export const PROOF_KID = "p1";
export const PROOF_KEYS = { p1: PUBLIC_KEY };

const b64url = {
  encode(bytes) {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  decode(text) {
    const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};
const latin1 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 65536) s += String.fromCharCode(...bytes.subarray(i, i + 65536)); return s; };
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// The line to put in a document before it is signed.
export const sealLine = (proof, kid = PROOF_KID) => `${MARK} ${b64url.encode(new TextEncoder().encode(JSON.stringify({ ...proof, kid })))} ${STAMP_BLANK} ${PLACEHOLDER}`;

// Where the seal sits in a file: { body, stamp, stampAt, sig, at (offset of sig) } or null.
export function findSeal(bytes) {
  const text = latin1(bytes);
  const [i, mark] = MARKS.map((k) => [text.lastIndexOf(k + " "), k]).sort((a, b) => b[0] - a[0])[0];
  if (i < 0) return null;
  const m = new RegExp(`^([A-Za-z0-9_-]+) ([A-Za-z0-9_.-]{${STAMP_LEN}}) ([A-Za-z0-9_.-]{${SIG_LEN}})`).exec(text.slice(i + mark.length + 1));
  if (!m) return null;
  const stampAt = i + mark.length + 2 + m[1].length;
  return { mark, bound: mark !== MARKS[0], body: m[1], stamp: m[2].replace(/\.+$/, ""), stampAt, sig: m[3], at: stampAt + STAMP_LEN + 1 };
}

const message = async (bytes, seal) => {
  const blank = new Uint8Array(bytes);
  blank.set(new TextEncoder().encode(STAMP_BLANK), seal.stampAt);
  blank.set(new TextEncoder().encode(PLACEHOLDER), seal.at);
  const digest = hex(await crypto.subtle.digest("SHA-256", blank));
  return new TextEncoder().encode(`${seal.mark}.${seal.body}.${digest}`);
};
const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));
const concat = (a, b) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
// What Workstub signs: PROOF-2 the message and the timestamp's hash; PROOF-1 the message.
const signed = async (seal, msg, token) => (seal.bound ? concat(msg, await sha256(token || new Uint8Array())) : msg);

// Fills in the timestamp and the signature.
//   sign: (Uint8Array message) => base64url Ed25519 signature
//   stamp: (Uint8Array hash) => RFC 3161 token bytes or null (optional)
export async function seal(bytes, sign, stamp = async () => null) {
  const s = findSeal(bytes);
  if (!s || s.sig !== PLACEHOLDER) throw new Error("seal: no unsigned proof in this file");
  const msg = await message(bytes, s);
  const out = new Uint8Array(bytes);
  let token = await stamp(await sha256(msg));
  if (token && b64url.encode(token).length > STAMP_LEN) token = null;
  if (token) out.set(new TextEncoder().encode(b64url.encode(token)), s.stampAt);
  const sig = await sign(await signed(s, msg, token && new Uint8Array(token)));
  if (sig.length !== SIG_LEN) throw new Error("seal: unexpected signature length");
  out.set(new TextEncoder().encode(sig), s.at);
  return out;
}

// { status: "valid" | "changed" | "none", proof?, bound? }
//   valid: Workstub made this exact file; proof says what it vouches for.
//   changed: it has Workstub's proof, but the file was edited after (proof shows the original).
//   none: no proof (made with the free tool, or re-saved by a program that dropped it).
// timestamp: null if the file has none, else { ok, time, authority, problem? } (site/tsa.js).
// bound: the timestamp is covered by Workstub's signature (PROOF-2); false for older documents.
// keys: Workstub's public key (one), or keys by id (PROOF_KEYS).
export async function checkSeal(bytes, keys = PROOF_KEYS) {
  bytes = new Uint8Array(bytes);
  const s = findSeal(bytes);
  if (!s) return { status: "none" };
  let proof;
  try { proof = JSON.parse(new TextDecoder().decode(b64url.decode(s.body))); } catch { return { status: "changed" }; }
  let ok = false;
  const msg = await message(bytes, s);
  const publicKey = typeof keys === "string" ? keys : keys[proof?.kid || "p1"];
  let token = null;
  try { token = s.stamp ? b64url.decode(s.stamp) : null; } catch { return { status: "changed", proof }; }
  try {
    const key = await crypto.subtle.importKey("raw", b64url.decode(publicKey), { name: "Ed25519" }, false, ["verify"]);
    ok = await crypto.subtle.verify({ name: "Ed25519" }, key, b64url.decode(s.sig), await signed(s, msg, token));
  } catch { ok = false; }
  const timestamp = token ? await checkToken(token, await sha256(msg)) : null;
  return { status: ok ? "valid" : "changed", proof, timestamp, bound: s.bound };
}
