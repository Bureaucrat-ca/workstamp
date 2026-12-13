// The CLI's side of the paid service: sign-in, the plan token, stamps and encrypted links.
// Kept in ~/.workstamp/account.json (session and plan tokens; no password exists).
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";
import { readToken } from "./tokens.mjs";

export const apiBase = () => (process.env.WORKSTAMP_API || "https://workstamp.dev").replace(/\/$/, "");
const accountPath = () => join(home(), "account.json");
export const account = () => readJson(accountPath(), {});
export const saveAccount = (a) => writeJson(accountPath(), a);

export class AccountError extends Error {}

export async function call(method, path, body, token) {
  let res;
  try {
    res = await fetch(apiBase() + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new AccountError(`Couldn't reach ${apiBase()}. Check your connection and try again.`);
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new AccountError(out.error || `The server answered ${res.status}.`);
  return out;
}

export async function startLogin(email) {
  await call("POST", "/api/login", { email });
  saveAccount({ ...account(), pending: email });
}

export async function finishLogin(code, email = account().pending) {
  if (!email) throw new AccountError("Start with: workstamp login you@example.com");
  const { session } = await call("POST", "/api/login/verify", { email, code });
  saveAccount({ email, session });
  return email;
}

// The plan token, refreshed from the server when it's older than a day or about to lapse.
// Offline, a still-valid token keeps paid commands working.
export async function planToken({ refresh = false } = {}) {
  const a = account();
  if (!a.session || !readToken(a.session, "session")) throw new AccountError("Sign in first: workstamp login you@example.com");
  const current = a.plan && readToken(a.plan, "plan");
  const fresh = current && a.planAt && Date.now() - a.planAt < 864e5;
  if (current && fresh && !refresh) return { token: a.plan, ...current };
  try {
    const p = await call("GET", "/api/plan", null, a.session);
    saveAccount({ ...account(), plan: p.token || null, planAt: Date.now() });
    if (!p.token) throw new AccountError("This needs a paid plan. See: workstamp plan");
    return { token: p.token, ...readToken(p.token, "plan") };
  } catch (e) {
    if (current && !(e instanceof AccountError && /paid plan/.test(e.message))) return { token: a.plan, ...current };
    throw e;
  }
}

export async function stampRoot(root, count, doc) {
  const { token } = await planToken();
  return (await call("POST", "/api/stamp", { root, doc, count }, token)).receipt;
}

// Links: the invoice is encrypted here with a fresh key; the server stores ciphertext only. The
// key travels in the URL's #fragment, which browsers never send to the server.
export function seal(obj) {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([iv, c.update(JSON.stringify(obj)), c.final(), c.getAuthTag()]);
  return { data: data.toString("base64url"), key: key.toString("base64url") };
}

export function unseal(data, key) {
  const buf = Buffer.from(data, "base64url");
  const d = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64url"), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString());
}

export async function shareLink(payload) {
  const { token } = await planToken();
  const { data, key } = seal(payload);
  const { id } = await call("POST", "/api/links", { data }, token);
  return `${apiBase()}/v/${id}#${key}`;
}
