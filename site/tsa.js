// RFC 3161 timestamps from an independent authority (DigiCert, else Sectigo): proof that a
// hash existed at a time, signed by someone other than Workstub. Runs in the browser and Node.
//   request(hash)            -> DER TimeStampReq (asks for the authority's certificates too)
//   tokenOf(responseDER)     -> the TimeStampToken, or throws if not granted
//   checkToken(token, hash)  -> { ok, time, authority, problem? }
// checkToken verifies the token's signature with the certificate inside it, that the certificate
// is a timestamping one (extended key usage timeStamping, critical, not a CA) valid at the stamp's
// time, and that it was signed by one of the authorities' timestamping CAs, pinned here by key:
// a certificate for anything else (a website's, say), even under the same roots, doesn't count.

export const AUTHORITIES = ["http://timestamp.digicert.com", "http://timestamp.sectigo.com"];

// Root public keys (SubjectPublicKeyInfo, base64) the timestamp chains must reach, copied from
// the operating system's trust store (not from any token): DigiCert Trusted Root G4, and
// USERTrust RSA Certification Authority (which signs Sectigo's Time Stamping Root R46).
export const ROOTS = {
  "DigiCert Trusted Root G4": "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAv+aQc2jeu+RdSjwwIjBpM+zCpyUuySE98orYWcLhKac9WKt2ms2uexuEDcQwH/MbpDgW61bGl20dq7J58soR0uRf1gU8Ug9SH8aeFaV+vp+pVxZZVXKvaJNwwrK6dZlqczKU0RBEEC7fgvMHhOZ0O21x4i0MG+4g1ckgHWMpLc7sXk7Ik/ghYZs06wXGXuxbGrzryc/NrDRAX7F6Zu53yEioZldXn1RYjgwrt0+nMNlW7sp7XeOtyU9e5TXnMcvak17cjo+A2raRmECQecN4x7axxLVqGDgDEI3Y1DekLgV9iPWCPhCRcKtVgkEy19sEcypukQF8IUzUvK4bA3VdeGbZOjFEmjNAvwjXWkmkwuapoGfdpCe8oU85tRFYF/ckXEaPZPfBaYh2mHY9WV1CdoeJl2l6SPDgohIbZpp0yt5LHucOY67m1O+SkjqePdwA5EUlibaaRBkrfsCUtNJhbesz2cXfSwQAzH0clcOP9yGyshG3u3/y1YxwLEFgqrFjGESVGnZifvaAsPvoZKYz0YkH4b235kOkGLimdwHhD5QMIR2yVCkliWzlDlJRR3S+Jqy2QXXeeqxfjT/JvNNBERJb5RBQ6zHFynIWIgnffEx1P2PsIV/EIFFrb7GrhotPwtZFX50g/KEexcCPorF+CiaZ9eRpL5gdLfXZqbId5RsCAwEAAQ==",
  "USERTrust RSA Certification Authority": "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAgBJlFzYOw9sIs9CsVw127c0n00ytUINh4qogTQktZAnczomfzD2p7PbPwdzx07HWezcoEStH2jnGvDoZtF+mvX2do2NCtnbyqTsrkfjib9DsFiCQCT7i6HTJGLSR1GJk23+jBvGIGGqQIjy8/hPwhxR79uQfjtTkUcYRZ0YIUcuGFFQ/vDP+fmyc/xadGL1RjjWmp2bIcmfbIWax1Jt4A8BQOujM8Ny8nkz+rwWWNR9XWrf/zvk9tyy29lTdyOcSOk2uTIq3XJq0tyA9yn8iNK5+O2hmAUTnAU5GU5szYPeUvlM3kHND8zLDU+/bqv50TmnHa4xgk97Exwzf4TKuzJM7UXiVZ4vuPVb+DNBpDxsP8yUmazNt925H+nND5X4OpWaxKXwyhGNVicQNwZNUMBkTrNN9N6frXTpsNVzbQdcS2qlJC9/YgIoJk2KOtWbPJYjNhLixP6Q5D9kCnusSTJV882sFqV4Wg8y4Z+LoE53MW4LTTLPtW//e5XOsIzstAL81VXQJSdhJWBp/kjbmUZIO8yZ9HE0XvMnsQybQv0FfQKlERPSZ51eHnlAfV1SoPv10Yy+xUGUJ5lhCLkMaTLTwJUdZ+gQek9QmRkpQgbLevni3/GcV4clXhB4PY9bpYrrWX1Uu6lzGKAgEJTm4Diup8kyXHAc/DVL17e8vgg8CAwEAAQ==",
};

// The authorities' timestamping CAs (SubjectPublicKeyInfo, base64), each checked to chain to
// one of ROOTS: DigiCert's 2025 and 2022 ones, Sectigo's R41 and R36. Tokens they sign are the
// ones trusted. An authority moving to a new CA needs it added here (tests/tsa.test.mjs stamps
// live with WORKSTUB_LIVE=1, which shows when).
export const INTERMEDIATES = {
  "DigiCert Trusted G4 TimeStamping RSA4096 SHA256 2025 CA1": "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAtHgx0wqYQXK+PEbAHKx126NGaHS0URedTa2NDZS1mZaDLFTtQ2oRjzUXMmxCqvkbsDpz4aH+qbxeLho8I6jY3xL1IusLopuW2qftJYJaDNs1+JH7Z+QdSKWM06qchUP+AbdJgMQB3h2DZ0Mal5kYp77jYMVQXSZH++0trj6Ao+xh/AS7sQRuQL37QXbDhAktVJMQbzIBHYJBYgzWIjk8eDrYhXDEpKk7RdoX0M980EpLtlrNyHw0Xm+nt5pnYJU3Gmq6bNMI1I7Gb5IBZK4ivbVCiZv7PNBYqHEpNVWC2ZQ8BbfnFRQVESYOszFI2Wv82wnJRfN20VRS3hpLgIR4hjzL0hpoYGk81coWJ+KdPvMvaB0WkE/2qHxJ0ucS638ZxqU14lDnki7CcoKCz6eum5A19WZQHkqUJfdkDjHkccpL6uoG8pbF0LJAQQZxst7VvwDDjAmSFTUms+wV/FbWBqi7fTJnjq3hj0XbQcd8hjj/q8d6ylgxCZSKi17yVp2NL+cnT6Toy+rN+nM8M7LnLqCrO2JP3oW//1sfuZDKiDEb1AQ8es9Xr/u6bDTnYCTKIsDq1BtmXUqEG1NqzJKS4kOmxkYp2WyODi7vQTCBZtVFJfVZ3j7OgWmnhFr4yUozZtqgPrHRVHhGNKlYzyjlroPxul+bgIspzOwbtmsgY1MCAwEAAQ==",
  "DigiCert Trusted G4 RSA4096 SHA256 TimeStamping CA": "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAxoY1BkmzwT1ySVFVxyUDxPKRN6mXUaHW0oPRnkyibaCwzIP5WvYRoUQVQl+kiPNo+n3znIkLf50fng8zH1ATCyZzlm34V6gCff1DtITaEfFzsbPuK4CEiiIY3+vaPcQXf6sZKz5C3GeO6lE98NZW1OcoLevTsbV15x8GZY2UKdPZ7Gnf2ZCHRgB720RBidx8ald68Dd5n12sy+iEZLRS8nZH92GDGd1ftFQLIWhuNyG7QKxfst5Kfc71ORJn7w6lY2zkpsUdzTYNXNXmG6jBZHRAp8ByxbpOH7G1WE15/tePc5OsLDnipUjW8LAxE6lXKZYnLvWHpo9OdhVVJnCYJn+gGkcgQ+NDY4B7dW4nJZCYOjgRs/b2nuY7W+yB3iIU2YIqx5K/oN7jPqJz+ucfWmyU8lKVEStYdEAoq3NDzt9KoRxrOMUp88qqlnNCaJ+2RrOdOqPVA+C/8KI8ykLcGEh/FDTP0kyr75s9/g64ZCr6dSgkQe1CvwWcZklSUPRR8zZJTYsg0ixXNXkrqPNFYLwjjVj33GHek/45wPmyMKVM1+mYSlg+0wOI/rOP015LdhJRk8mMDDtbiiKowSYI+RQQEgN9XyO7ZONj4KbhPvbCdLI/Hgl27KtdRnXiYKNYCQEoAA6EVO7O6V3IXjASvUaetdN2udIOa5kM0jO0zbECAwEAAQ==",
  "Sectigo Public Time Stamping CA R41": "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAruRKogGtghxi+WYtW5oDzPDVF8GGSfgbUKh6bONxi0wvrI1S8qbAYfvLr/ky5ILVRg//70pgNKq8xC3/WEQodjEwAP2hmkGShoNAUQps4kd6Wwp74Fo7RlwQ1Mp949ytpWQDvCsYBbZccDmBAJC/ggqiuL/c805fGcMw6TzIgyBWuUx5PGp9YnheSNPXFzaz0MPtREdZYk4WhtM+hazqasMWVpj0WUAcNhN9vO/FAdWy9Gafdb7lmYLDKTTYjwqAY9P9RfixPPjUaJH6mnBSNBdrX7a0Qdlux0ApS0fc48RW1m+W3tq3HiHzch1FHyhiLzCNjc6MUpcV5xalBvPOw/FtQo/AxaJOvPCSsVrx0f/WkMpEm3fvVbrY9+oo9rIKv9ducE6VGfwIAtKYedG0bO4Ba1MmlxPcErDqjLwggvrBJu73fwXpkhtE0hzV0psgm2vhQs3pHll9N00SHBdy2qndEcNuDh+46XouM2hoXCO533YQQOHPEUnMTWOo3hyxx5kjDE5PVqp+x+HS4VAT+WBMG4GzeLr9YvZbU5x5YvLdcR1dErV/QRYK55rp019fZFF2NR+TkSW0WcmQ3b5taGcrXg49EpzKM6/mEpnSJXg1E13X6GO29rWs/LNvkGzsS8XGoRCGBls6ruofeebSsHADR3GeIE5gIU927bjokLECAwEAAQ==",
  "Sectigo Public Time Stamping CA R36": "MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAzZjYQ0GrboIr7PYzfiY05ImM0+8iEoBUPu8mr4wOgYPjoiIz5vzf7d5wu8GFK1JWN5hciN9rdqOhbdxLcSVwnOTJmUGfAMQm4eXOls3iQwfapEFWuOsYmBKXPNSpwZAFoLGl5y1EaGGc5LByM8wjcbSF52/Z42YaJRsPXY545E3QAPN2mxDh0OLozhiGgYT1xtjXVfEzYBVmfQaI5QL35cTTAjsJAp85R+KAsOfuL9Z7LFnjdcuPkZWjssMETFIueH69rxbFOUD64G+rUo7xFIdRAuDNvWBsv0iGDPGaR2nZlY24tz5fISYk1sPY4gir99aXAGnoo0vX3Okew4MsiyBn5ZnUDMKzUcQrpVavGacrIkmDYu/bcOUR1mVBIZ0X7P4bKf38JF7Mp7tY3LFF/h7hvBS2tgTYXlD7TnIMPrxyXCfB5yQq3FFoXRXM3/DvqQ4shoVWF/mwwz9xoRku05iphp22fTfjKRIVpm4gFT24JKspEpM8mFa9eTgKWWCvAgMBAAE=",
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
    validity: kids(t[i + 3], buf).map((x) => when(x)),
    ext: Object.fromEntries((t.find((x) => x.tag === 0xa3) ? kids(kids(t.find((x) => x.tag === 0xa3), buf)[0], buf) : []).map((e) => {
      const [id, ...rest] = kids(e, buf);
      const critical = rest.length === 2 && rest[0].tag === 0x01 && rest[0].body[0] !== 0;
      return [oid(id.body), { critical, value: rest.at(-1).body }];
    })),
    spkiAlg: oid(kids(kids(t[i + 5], buf)[0], buf)[0].body),
    curve: (() => { const a = kids(kids(t[i + 5], buf)[0], buf); return a[1] && a[1].tag === 0x06 ? oid(a[1].body) : null; })(),
  };
}

// UTCTime (YYMMDDHHMMSSZ) or GeneralizedTime (YYYYMMDDHHMMSS[.fff]Z), as ms.
function when(node) {
  const s = new TextDecoder().decode(node.body);
  const full = node.tag === 0x17 ? (Number(s.slice(0, 2)) < 50 ? "20" : "19") + s : s;
  return Date.UTC(+full.slice(0, 4), +full.slice(4, 6) - 1, +full.slice(6, 8), +full.slice(8, 10), +full.slice(10, 12), +full.slice(12, 14));
}
const TIMESTAMPING = "1.3.6.1.5.5.7.3.8", EKU = "2.5.29.37", BASIC = "2.5.29.19";
// basicConstraints cA (false when absent); extendedKeyUsage's purposes.
const isCA = (c) => { const b = c.ext[BASIC]; if (!b) return false; const seq = read(b.value); const first = kids(seq, b.value)[0]; return !!first && first.tag === 0x01 && first.body[0] !== 0; };
const purposes = (c) => { const e = c.ext[EKU]; return e ? kids(read(e.value), e.value).map((k) => oid(k.body)) : []; };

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
export async function checkToken(token, hash, pins = INTERMEDIATES) {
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
    const at = when({ tag: 0x18, body: tst[4].body });
    const time = new Date(at).toISOString();
    if (isNaN(at) || !/^\d{14}/.test(g)) return { ok: false, problem: "unreadable timestamp" };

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

    // A timestamping certificate, used while it was valid (RFC 3161 2.3)...
    const untrusted = (problem) => ({ ok: false, time, authority: leaf.subjectName, problem });
    if (!leaf.ext[EKU]?.critical || purposes(leaf).join() !== TIMESTAMPING || isCA(leaf)) return untrusted("the timestamp wasn't signed by a timestamping certificate");
    if (!(leaf.validity[0] <= at && at <= leaf.validity[1])) return untrusted("the timestamp's certificate wasn't valid at its time");
    // ...signed by one of the authorities' timestamping CAs (pinned by key). If the token carries
    // that CA's certificate, it must be a CA, valid then too.
    const [k, h] = SIGS[leaf.alg] || [];
    if (!k) return untrusted("the timestamp authority isn't one Workstub trusts");
    for (const b of Object.values(pins)) {
      const ca = { spki: Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0)), curve: null };
      if (!(await verifyWith(ca, k, h, leaf.sig, leaf.tbs))) continue;
      const shown = certs.find((x) => eq(x.subject, leaf.issuer) && eq(x.spki, ca.spki));
      if (shown && (!isCA(shown) || !(shown.validity[0] <= at && at <= shown.validity[1]))) return untrusted("the timestamp authority's certificate isn't a valid CA");
      return { ok: true, time, authority: leaf.subjectName };
    }
    return untrusted("the timestamp authority isn't one Workstub trusts");
  } catch {
    return { ok: false, problem: "unreadable timestamp" };
  }
}
