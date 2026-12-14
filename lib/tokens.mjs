// Signed tokens: base64url(JSON) + "." + base64url(Ed25519 signature of that text).
// The server signs (sessions, plans, stamps); anyone with the public key can check, offline.
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { canonical } from "./store.mjs";

// Workstub's production public key. Tests and local servers override it with WORKSTUB_PUBLIC_KEY.
export const PUBLIC_KEY = "FeWte-X2w9Q9SQHHR9vE0P6PyTs2HScGTG4oEd-dKJ0";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
export const publicKeyObject = (raw = process.env.WORKSTUB_PUBLIC_KEY || PUBLIC_KEY) =>
  createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw, "base64url")]), format: "der", type: "spki" });

export const privateKeyObject = (b64) => createPrivateKey({ key: Buffer.from(b64, "base64"), format: "der", type: "pkcs8" });
export const rawPublicKey = (priv) => createPublicKey(priv).export({ type: "spki", format: "der" }).subarray(-32).toString("base64url");

export function signToken(payload, priv) {
  const body = Buffer.from(canonical(payload)).toString("base64url");
  return body + "." + sign(null, Buffer.from(body), priv).toString("base64url");
}

// Returns the payload if the signature is good, the kind matches and it hasn't expired; else null.
// pub given (the server): checked against it. Not given (this computer): a token naming a key
// (kid: sign-in tokens once the server has their own key, docs/keys.md) can't be checked here and
// is only read; the server checks it on every use. Other kinds (receipts) are always checked.
const AUTH_KINDS = ["session", "plan", "mcp"]; // the only kinds read here without the key
export function readToken(token, kind, now = Date.now(), pub) {
  if (typeof token !== "string") return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    const unchecked = pub === undefined && payload.kid !== undefined && AUTH_KINDS.includes(kind);
    if (!unchecked && !verify(null, Buffer.from(body), pub || publicKeyObject(), Buffer.from(sig, "base64url"))) return null;
    if (kind && payload.kind !== kind) return null;
    if (payload.exp && payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}
