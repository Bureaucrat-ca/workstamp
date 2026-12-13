// The CLI's side of the paid service: sign-in, the plan token and stamps.
// Kept in ~/.workstamp/account.json (session and plan tokens; no password exists).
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


