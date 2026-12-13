// RFC 3161 timestamps from an independent authority (DigiCert, else Sectigo): proof that a
// hash existed at a time, signed by someone other than Workstamp. Runs in the browser and Node.
//   request(hash)            -> DER TimeStampReq (asks for the authority's certificates too)
//   tokenOf(responseDER)     -> the TimeStampToken, or throws if not granted
//   checkToken(token, hash)  -> { ok, time, authority, problem? }
// checkToken verifies the token's signature with the certificate inside it, then that
// certificate's chain up to a pinned root, so trust doesn't rest on what the file says.

export const AUTHORITIES = ["http://timestamp.digicert.com", "http://timestamp.sectigo.com"];

// Root public keys (SubjectPublicKeyInfo, base64) the timestamp chains must reach, copied from
// the operating system's trust store (not from any token): DigiCert Trusted Root G4, and
// USERTrust RSA Certification Authority (which signs Sectigo's Time Stamping Root R46).
export const ROOTS = {
  "DigiCert Trusted Root G4": "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAv+aQc2jeu+RdSjwwIjBpM+zCpyUuySE98orYWcLhKac9WKt2ms2uexuEDcQwH/MbpDgW61bGl20dq7J58soR0uRf1gU8Ug9SH8aeFaV+vp+pVxZZVXKvaJNwwrK6dZlqczKU0RBEEC7fgvMHhOZ0O21x4i0MG+4g1ckgHWMpLc7sXk7Ik/ghYZs06wXGXuxbGrzryc/NrDRAX7F6Zu53yEioZldXn1RYjgwrt0+nMNlW7sp7XeOtyU9e5TXnMcvak17cjo+A2raRmECQecN4x7axxLVqGDgDEI3Y1DekLgV9iPWCPhCRcKtVgkEy19sEcypukQF8IUzUvK4bA3VdeGbZOjFEmjNAvwjXWkmkwuapoGfdpCe8oU85tRFYF/ckXEaPZPfBaYh2mHY9WV1CdoeJl2l6SPDgohIbZpp0yt5LHucOY67m1O+SkjqePdwA5EUlibaaRBkrfsCUtNJhbesz2cXfSwQAzH0clcOP9yGyshG3u3/y1YxwLEFgqrFjGESVGnZifvaAsPvoZKYz0YkH4b235kOkGLimdwHhD5QMIR2yVCkliWzlDlJRR3S+Jqy2QXXeeqxfjT/JvNNBERJb5RBQ6zHFynIWIgnffEx1P2PsIV/EIFFrb7GrhotPwtZFX50g/KEexcCPorF+CiaZ9eRpL5gdLfXZqbId5RsCAwEAAQ==",
  "USERTrust RSA Certification Authority": "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAgBJlFzYOw9sIs9CsVw127c0n00ytUINh4qogTQktZAnczomfzD2p7PbPwdzx07HWezcoEStH2jnGvDoZtF+mvX2do2NCtnbyqTsrkfjib9DsFiCQCT7i6HTJGLSR1GJk23+jBvGIGGqQIjy8/hPwhxR79uQfjtTkUcYRZ0YIUcuGFFQ/vDP+fmyc/xadGL1RjjWmp2bIcmfbIWax1Jt4A8BQOujM8Ny8nkz+rwWWNR9XWrf/zvk9tyy29lTdyOcSOk2uTIq3XJq0tyA9yn8iNK5+O2hmAUTnAU5GU5szYPeUvlM3kHND8zLDU+/bqv50TmnHa4xgk97Exwzf4TKuzJM7UXiVZ4vuPVb+DNBpDxsP8yUmazNt925H+nND5X4OpWaxKXwyhGNVicQNwZNUMBkTrNN9N6frXTpsNVzbQdcS2qlJC9/YgIoJk2KOtWbPJYjNhLixP6Q5D9kCnusSTJV882sFqV4Wg8y4Z+LoE53MW4LTTLPtW//e5XOsIzstAL81VXQJSdhJWBp/kjbmUZIO8yZ9HE0XvMnsQybQv0FfQKlERPSZ51eHnlAfV1SoPv10Yy+xUGUJ5lhCLkMaTLTwJUdZ+gQek9QmRkpQgbLevni3/GcV4clXhB4PY9bpYrrWX1Uu6lzGKAgEJTm4Diup8kyXHAc/DVL17e8vgg8CAwEAAQ==",
};

// --- DER ----------------------------------------------------------------------------------
function read(buf, at = 0) {
  const tag = buf[at];
  let len = buf[at + 1], head = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[at + 2 + i];
    head = 2 + n;
  }
  const start = at + head;
  return { tag, start, end: start + len, all: buf.subarray(at, start + len), body: buf.subarray(start, start + len) };
}
function kids(node, buf) {
  const out = [];
  for (let at = node.start; at < node.end;) { const k = read(buf, at); out.push(k); at = k.end; }
  return out;
}
const oid = (b) => {
  const out = [Math.floor(b[0] / 40), b[0] % 40];
  let v = 0;
  for (let i = 1; i < b.length; i++) { v = v * 128 + (b[i] & 0x7f); if (!(b[i] & 0x80)) { out.push(v); v = 0; } }
  return out.join(".");
};
const len = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
const der = (tag, ...parts) => { const body = parts.flatMap((p) => [...p]); return Uint8Array.from([tag, ...len(body.length), ...body]); };
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sha = async (alg, data) => new Uint8Array(await crypto.subtle.digest(alg, data));

const SHA256_OID = [0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01];
const HASHES = { "2.16.840.1.101.3.4.2.1": "SHA-256", "2.16.840.1.101.3.4.2.2": "SHA-384", "2.16.840.1.101.3.4.2.3": "SHA-512" };
const SIGS = {
  "1.2.840.113549.1.1.11": ["RSA", "SHA-256"], "1.2.840.113549.1.1.12": ["RSA", "SHA-384"], "1.2.840.113549.1.1.13": ["RSA", "SHA-512"],
  "1.2.840.10045.4.3.2": ["EC", "SHA-256"], "1.2.840.10045.4.3.3": ["EC", "SHA-384"], "1.2.840.10045.4.3.4": ["EC", "SHA-512"],
};

// --- Request and response -------------------------------------------------------------------
export function request(hash) {
  const nonce = crypto.getRandomValues(new Uint8Array(8)); nonce[0] &= 0x7f;
  return der(0x30, [0x02, 0x01, 0x01], der(0x30, der(0x30, SHA256_OID, [0x05, 0x00]), der(0x04, hash)), der(0x02, nonce), [0x01, 0x01, 0xff]);
}

export function tokenOf(resp) {
  resp = new Uint8Array(resp);
  const top = kids(read(resp), resp);
  const status = kids(top[0], resp)[0].body[0];
  if (status > 1 || !top[1]) throw new Error(`timestamp refused (status ${status})`);
  return top[1].all.slice();
}

// Asks each authority in turn. Returns the token (Uint8Array) or null if none answered.
export async function timestamp(hash, { fetch: get = fetch, timeoutMs = 5000 } = {}) {
  for (const url of AUTHORITIES) {
    try {
      const res = await get(url, { method: "POST", headers: { "Content-Type": "application/timestamp-query" }, body: request(hash), signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return tokenOf(new Uint8Array(await res.arrayBuffer()));
    } catch { /* next authority */ }
  }
  return null;
}

// --- Certificates ----------------------------------------------------------------------------
function cert(node, buf) {
  const [tbs, alg, sig] = kids(node, buf);
  const t = kids(tbs, buf);
  const i = t[0].tag === 0xa0 ? 1 : 0; // explicit version
  const name = (n) => {
    let cn = "", o = "";
    for (const rdn of kids(n, buf)) for (const atv of kids(rdn, buf)) {
      const [type, value] = kids(atv, buf);
      const s = new TextDecoder().decode(value.body);
      if (oid(type.body) === "2.5.4.3") cn = s; else if (oid(type.body) === "2.5.4.10") o = s;
    }
    return cn || o;
  };
  return {
    tbs: tbs.all, alg: oid(kids(alg, buf)[0].body), sig: sig.body.subarray(1),
    serial: t[i].body, issuer: t[i + 2].all, subject: t[i + 4].all, subjectName: name(t[i + 4]), spki: t[i + 5].all,
    spkiAlg: oid(kids(kids(t[i + 5], buf)[0], buf)[0].body),
    curve: (() => { const a = kids(kids(t[i + 5], buf)[0], buf); return a[1] && a[1].tag === 0x06 ? oid(a[1].body) : null; })(),
  };
}

// ECDSA signatures are DER (r, s); WebCrypto wants r || s of the curve's size.
function rawEcdsa(sig, size) {
  const [r, s] = kids(read(sig), sig).map((k) => k.body);
  const fit = (x) => { x = x[0] === 0 ? x.subarray(1) : x; const out = new Uint8Array(size); out.set(x, size - x.length); return out; };
  return Uint8Array.from([...fit(r), ...fit(s)]);
}
const CURVES = { "1.2.840.10045.3.1.7": ["P-256", 32], "1.3.132.0.34": ["P-384", 48], "1.3.132.0.35": ["P-521", 66] };

async function verifyWith(c, kind, hash, sig, data) {
  try {
    if (kind === "RSA") {
      const key = await crypto.subtle.importKey("spki", c.spki, { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);
      return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, data);
    }
    const [namedCurve, size] = CURVES[c.curve] || [];
    if (!namedCurve) return false;
    const key = await crypto.subtle.importKey("spki", c.spki, { name: "ECDSA", namedCurve }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash }, key, rawEcdsa(sig, size), data);
  } catch { return false; }
}
const keyKind = (c) => (c.spkiAlg === "1.2.840.10045.2.1" ? "EC" : "RSA");

// --- Token -----------------------------------------------------------------------------------
export async function checkToken(token, hash, roots = ROOTS) {
  try {
    token = new Uint8Array(token);
    const ci = kids(read(token), token);
    const sd = kids(kids(ci[1], token)[0], token);
    let i = 2;
    const encap = kids(sd[i++], token);
    const tstOctets = kids(encap[1], token)[0];
    const certs = sd[i].tag === 0xa0 ? kids(sd[i++], token).map((n) => cert(n, token)) : [];
    if (sd[i].tag === 0xa1) i++;
    const signer = kids(kids(sd[i], token)[0], token);

    // What was stamped, and when.
    const tst = kids(read(tstOctets.body), tstOctets.body);
    const imprint = kids(tst[2], tstOctets.body);
    if (!eq(imprint[1].body, hash)) return { ok: false, problem: "the timestamp is for something else" };
    const g = new TextDecoder().decode(tst[4].body);
    const time = new Date(`${g.slice(0, 4)}-${g.slice(4, 6)}-${g.slice(6, 8)}T${g.slice(8, 10)}:${g.slice(10, 12)}:${g.slice(12, 14)}Z`).toISOString();

    // The signed attributes hold the hash of the timestamp info; the signature covers them.
    let j = 2;
    const digestAlg = HASHES[oid(kids(signer[j++], token)[0].body)];
    const attrs = signer[j].tag === 0xa0 ? signer[j++] : null;
    if (!attrs || !digestAlg) return { ok: false, problem: "unsupported timestamp format" };
    const sigAlg = oid(kids(signer[j++], token)[0].body);
    const signature = signer[j].body;
    const want = await sha(digestAlg, tstOctets.body);
    const md = kids(attrs, token).find((a) => oid(kids(a, token)[0].body) === "1.2.840.113549.1.9.4");
    if (!md || !eq(kids(kids(md, token)[1], token)[0].body, want)) return { ok: false, problem: "the timestamp's contents were changed" };
    const signedAttrs = Uint8Array.from(attrs.all); signedAttrs[0] = 0x31;
    const kind = SIGS[sigAlg]?.[0] || (sigAlg === "1.2.840.10045.2.1" ? "EC" : "RSA");
    let leaf = null;
    for (const c of certs) if (keyKind(c) === kind && (await verifyWith(c, kind, digestAlg, signature, signedAttrs))) { leaf = c; break; }
    if (!leaf) return { ok: false, problem: "the timestamp's signature doesn't check out" };

    // Walk the chain: each certificate signed by its issuer's key, until one is signed by (or is)
    // a pinned root.
    const pinned = Object.values(roots).map((b) => ({ spki: Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0)), curve: null, spkiAlg: "1.2.840.113549.1.1.1" }));
    let c = leaf;
    for (let n = 0; n < 6; n++) {
      if (pinned.some((r) => eq(r.spki, c.spki))) return { ok: true, time, authority: leaf.subjectName };
      const [k, h] = SIGS[c.alg] || [];
      if (!k) break;
      for (const r of pinned) if (await verifyWith(r, k, h, c.sig, c.tbs)) return { ok: true, time, authority: leaf.subjectName };
      const up = certs.find((x) => eq(x.subject, c.issuer) && x !== c);
      if (!up || !(await verifyWith(up, k, h, c.sig, c.tbs))) break;
      c = up;
    }
    return { ok: false, time, authority: leaf.subjectName, problem: "the timestamp authority isn't one Workstamp trusts" };
  } catch {
    return { ok: false, problem: "unreadable timestamp" };
  }
}
