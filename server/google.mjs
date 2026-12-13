// Sign in with Google: checks the ID token (a JWT) that Google's button hands the page.
// RS256 against Google's published keys (cached as long as Google says), issued by Google, for
// our OAuth client, in date, with a verified email. Only the email is used.
import { createPublicKey, verify } from "node:crypto";

const CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["accounts.google.com", "https://accounts.google.com"];
const SKEW = 60; // seconds

// Google's keys and how long they may be kept, from Cache-Control's max-age.
export async function googleJwks() {
  const res = await fetch(CERTS);
  if (!res.ok) throw new Error(`Google's keys: HTTP ${res.status}`);
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") || "")?.[1] || 0);
  return { keys: (await res.json()).keys, maxAge };
}

// verify(credential) -> the lowercased email, or null when the token isn't good.
export function googleVerifier({ clientId, jwks = googleJwks, now = () => Date.now() }) {
  let cache = { keys: [], until: 0, fetched: 0 };
  async function keyFor(kid) {
    const find = () => cache.keys.find((k) => k.kid === kid && k.kty === "RSA");
    // Kept until max-age; Google rotates its keys, so an unknown kid fetches them again, at most once a minute.
    if (cache.until < now() || (!find() && cache.fetched < now() - 60e3)) {
      const { keys, maxAge } = await jwks();
      cache = { keys: Array.isArray(keys) ? keys : [], until: now() + maxAge * 1000, fetched: now() };
    }
    return find();
  }
  const part = (s) => { try { return JSON.parse(Buffer.from(s, "base64url").toString()); } catch { return null; } };

  return async function verifyGoogle(credential) {
    if (!clientId || typeof credential !== "string" || credential.length > 8000) return null;
    const [h, p, s, extra] = credential.split(".");
    if (!s || extra !== undefined) return null;
    const head = part(h), claims = part(p);
    if (head?.alg !== "RS256" || typeof head.kid !== "string" || !claims) return null;
    const jwk = await keyFor(head.kid);
    if (!jwk) return null;
    let key;
    try { key = createPublicKey({ key: jwk, format: "jwk" }); } catch { return null; }
    if (!verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"))) return null;
    const t = now() / 1000;
    if (!ISSUERS.includes(claims.iss) || claims.aud !== clientId) return null;
    if (!(claims.exp > t - SKEW) || !(claims.iat < t + SKEW)) return null;
    if (claims.email_verified !== true || typeof claims.email !== "string") return null;
    return claims.email.trim().toLowerCase();
  };
}
