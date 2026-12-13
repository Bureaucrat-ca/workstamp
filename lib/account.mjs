// The CLI's side of the paid service: sign-in, the plan token and stamps.
// Kept in ~/.workstub/account.json (session and plan tokens; no password exists).
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";
import { readToken } from "./tokens.mjs";

export const apiBase = () => (process.env.WORKSTUB_API || "https://workstub.dev").replace(/\/$/, "");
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
  if (!email) throw new AccountError("Start with: workstub login you@example.com");
  const { session } = await call("POST", "/api/login/verify", { email, code });
  // plan: null until known. Its name in the file is what tells the recorder (hooks/record.sh) that
  // this computer is signed in, so it syncs new work in the background, plan or not.
  saveAccount({ email, session, plan: null });
  return email;
}

// The plan token, refreshed from the server when it's older than a day or about to lapse.
// Offline, a still-valid token keeps paid commands working.
export async function planToken({ refresh = false } = {}) {
  const a = account();
  if (!a.session || !readToken(a.session, "session")) throw new AccountError("Sign in first: workstub login you@example.com");
  const current = a.plan && readToken(a.plan, "plan");
  const fresh = current && a.planAt && Date.now() - a.planAt < 864e5;
  if (current && fresh && !refresh) return { token: a.plan, ...current };
  // No plan an hour ago: asked again only after that, or when refreshing (workstub plan, make).
  if (!current && !refresh && a.planAt && Date.now() - a.planAt < 3600e3) throw new AccountError("This needs a paid plan. See: workstub plan");
  try {
    const p = await call("GET", "/api/plan", null, a.session);
    saveAccount({ ...account(), plan: p.token || null, planAt: Date.now() });
    if (!p.token) throw new AccountError("This needs a paid plan. See: workstub plan");
    return { token: p.token, ...readToken(p.token, "plan") };
  } catch (e) {
    if (current && !(e instanceof AccountError && /paid plan/.test(e.message))) return { token: a.plan, ...current };
    throw e;
  }
}

// The token for the account's records, free or Professional: the plan token when there is a plan,
// else the sign-in session (also when the plan can't be asked for now). Throws AccountError when
// not signed in.
export async function accountToken() {
  try { return (await planToken()).token; } catch (e) {
    if (e instanceof AccountError && !/Sign in first/.test(e.message)) return account().session;
    throw e;
  }
}

export async function stampRoot(root, count, doc) {
  const { token } = await planToken();
  return (await call("POST", "/api/stamp", { root, doc, count }, token)).receipt;
}



// The plan a token carries, if it is a plan token (else null).
export const readPlan = (token) => readToken(token, "plan");
