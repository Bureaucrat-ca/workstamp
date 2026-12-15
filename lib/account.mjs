// The CLI's side of the paid service: sign-in, the plan token and stamps.
// Kept in <home>/account.json (session and plan tokens; no password exists).
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { home, readJson, writeSecret } from "./store.mjs";
import { readToken } from "./tokens.mjs";
import { isCertError, netFetch } from "./net.mjs";

export const apiBase = () => (process.env.WORKSTUB_API || "https://workstub.dev").replace(/\/$/, "");
const accountPath = () => join(home(), "account.json");
export const account = () => readJson(accountPath(), {});
export const saveAccount = (a) => writeSecret(accountPath(), a);

export class AccountError extends Error {}

// Why a request didn't get an answer, in words: node's fetch puts the code in e.cause, bun's on e.
export function netError(e, base = apiBase()) {
  const code = e?.cause?.code || e?.code || "";
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (isCertError(e)) return new AccountError(`Couldn't reach ${base}: its TLS certificate isn't trusted on this computer (${code || e?.cause?.message}). A VPN, proxy or antivirus that inspects secure connections may be in the way: its certificate authority must be trusted by the system (or named in NODE_EXTRA_CA_CERTS).`);
  const why = code || e?.cause?.message || e?.message || "no answer";
  return new AccountError(`Couldn't reach ${base} (${why}). Check your connection${proxy ? ` and the proxy (HTTPS_PROXY=${proxy.replace(/\/\/[^@/]*@/, "//")})` : ""} and try again.`);
}

// Every call ends: one that hangs (a connection that stalls) would hold sync's lock forever,
// alive and refreshed, and no later sync would run. A minute covers the largest upload.
const callTimeout = () => Number(process.env.WORKSTUB_CALL_TIMEOUT_MS) || 60e3;
export async function call(method, path, body, token) {
  let res, out;
  const signal = AbortSignal.timeout(callTimeout());
  try {
    res = await netFetch(apiBase() + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    out = await res.json().catch((e) => { if (signal.aborted) throw e; return {}; });
  } catch (e) {
    throw netError(signal.aborted ? { message: `no answer in ${Math.round(callTimeout() / 1000)} s` } : e);
  }
  if (!res.ok) throw Object.assign(new AccountError(out.error || `The server answered ${res.status}.`), { status: res.status });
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
  if (!a.session || !readToken(a.session, "session")) throw new AccountError("Sign in first: workstub login");
  const current = a.plan && readToken(a.plan, "plan");
  const fresh = current && a.planAt && Date.now() - a.planAt < 864e5;
  if (current && fresh && !refresh) return { token: a.plan, ...current };
  // No plan an hour ago: asked again only after that, or when refreshing (workstub status).
  if (!current && !refresh && a.planAt && Date.now() - a.planAt < 3600e3) throw new AccountError("This needs Workstub Professional.");
  try {
    const p = await call("GET", "/api/plan", null, a.session);
    saveAccount({ ...account(), plan: p.token || null, planAt: Date.now() });
    if (!p.token) throw new AccountError("This needs Workstub Professional.");
    return { token: p.token, ...readToken(p.token, "plan") };
  } catch (e) {
    if (current && !(e instanceof AccountError && /Professional/.test(e.message))) return { token: a.plan, ...current };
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

// A short-lived token for the MCP server (scope "mcp"), traded for this computer's sign-in, so the
// agent's MCP connection needs no second browser sign-in (plugin.json: headersHelper runs
// `workstub token`). POST /api/token/mcp with the session -> { access_token, expires_in }. Kept in
// mcp-token.json (owner only) until a minute before it ends; null when not signed in, or when the
// account doesn't give one (then the agent signs in to the MCP server itself).
const mcpPath = () => join(home(), "mcp-token.json");
const fingerprint = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
export async function mcpToken({ timeout = 5000, now = Date.now() } = {}) {
  const { session } = account();
  if (!session) return null;
  const cached = readJson(mcpPath(), null);
  if (cached?.token && cached.of === fingerprint(session) && cached.exp - 60_000 > now) return cached.token;
  let res;
  try { res = await netFetch(`${apiBase()}/api/token/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session}` }, body: "{}", signal: AbortSignal.timeout(timeout) }); }
  catch { return null; }
  const body = await res.json().catch(() => null);
  if (!res.ok || typeof body?.access_token !== "string" || !(body.expires_in > 0)) return null;
  writeSecret(mcpPath(), { token: body.access_token, exp: now + body.expires_in * 1000, of: fingerprint(session) });
  return body.access_token;
}
export const forgetMcpToken = () => rmSync(mcpPath(), { force: true });
