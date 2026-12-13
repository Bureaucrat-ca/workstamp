// The proof inside a Workstamp Professional document (timesheet, work report or invoice).
// Runs in the browser (workstamp.dev/verify) and in Node (the server and `workstamp verify`).
//
// A document carries one line of ASCII, invisible to readers of the file:
//   WORKSTAMP-PROOF-1 <body> <sig>
// body: base64url of the JSON proof (what Workstamp vouches for: each line's date, session,
//   hours, and when Workstamp received the session's record).
// sig: 86 base64url characters, Workstamp's Ed25519 signature of
//   "WORKSTAMP-PROOF-1.<body>.<sha256 of the whole file, with sig written as 86 dots>".
// So the signature covers every byte of the file: change anything and it no longer verifies.
// PDF: the line is a comment after the header. XLSX: it is the zip's comment.

export const MARK = "WORKSTAMP-PROOF-1";
export const SIG_LEN = 86;
export const PLACEHOLDER = ".".repeat(SIG_LEN);
export const PUBLIC_KEY = "FeWte-X2w9Q9SQHHR9vE0P6PyTs2HScGTG4oEd-dKJ0";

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
export const sealLine = (proof) => `${MARK} ${b64url.encode(new TextEncoder().encode(JSON.stringify(proof)))} ${PLACEHOLDER}`;

// Where the seal sits in a file: { body, at (offset of sig), sig } or null.
export function findSeal(bytes) {
  const text = latin1(bytes);
  const i = text.lastIndexOf(MARK + " ");
  if (i < 0) return null;
  const m = /^([A-Za-z0-9_-]+) ([A-Za-z0-9_.-]{86})/.exec(text.slice(i + MARK.length + 1));
  if (!m) return null;
  return { body: m[1], sig: m[2], at: i + MARK.length + 2 + m[1].length };
}

const message = async (bytes, seal) => {
  const blank = new Uint8Array(bytes);
  blank.set(new TextEncoder().encode(PLACEHOLDER), seal.at);
  const digest = hex(await crypto.subtle.digest("SHA-256", blank));
  return new TextEncoder().encode(`${MARK}.${seal.body}.${digest}`);
};

// Fills in the signature. sign: (Uint8Array message) => base64url signature (Ed25519).
export async function seal(bytes, sign) {
  const s = findSeal(bytes);
  if (!s || s.sig !== PLACEHOLDER) throw new Error("seal: no unsigned proof in this file");
  const sig = await sign(await message(bytes, s));
  if (sig.length !== SIG_LEN) throw new Error("seal: unexpected signature length");
  const out = new Uint8Array(bytes);
  out.set(new TextEncoder().encode(sig), s.at);
  return out;
}

// { status: "valid" | "changed" | "none", proof? }
//   valid: Workstamp made this exact file; proof says what it vouches for.
//   changed: it has Workstamp's proof, but the file was edited after (proof shows the original).
//   none: no proof (made with the free tool, or re-saved by a program that dropped it).
export async function checkSeal(bytes, publicKey = PUBLIC_KEY) {
  bytes = new Uint8Array(bytes);
  const s = findSeal(bytes);
  if (!s) return { status: "none" };
  let proof;
  try { proof = JSON.parse(new TextDecoder().decode(b64url.decode(s.body))); } catch { return { status: "changed" }; }
  let ok = false;
  try {
    const key = await crypto.subtle.importKey("raw", b64url.decode(publicKey), { name: "Ed25519" }, false, ["verify"]);
    ok = await crypto.subtle.verify({ name: "Ed25519" }, key, b64url.decode(s.sig), await message(bytes, s));
  } catch { ok = false; }
  return { status: ok ? "valid" : "changed", proof };
}
