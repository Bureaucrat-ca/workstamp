// The server's handler (server/app.mjs) on fakes, for unit tests that call it as the site, a
// computer or an agent would: no network, no browser.
import { createHash, randomBytes } from "node:crypto";
import { api, respond } from "../server/app.mjs";
import { installFakes } from "../server/fakes.mjs";

export const SITE = "http://127.0.0.1:1";

// A server on fakes, counting store reads and every email sent.
export function make(extra = {}) {
  const { deps: d0, page } = installFakes();
  const deps = { ...d0, ...extra };
  const mails = [];
  const mail0 = deps.mail;
  deps.mail = async (...a) => { mails.push(a); return mail0(...a); };
  const counts = { get: 0 };
  const s = deps.store;
  deps.store = { ...s, get: async (k) => { counts.get++; return s.get(k); } };
  const h = api({ ...deps, site: SITE });
  const call = async (method, path, body, token, ip = "1.1.1.1") => {
    const out = await respond(h, { method, url: path, headers: token ? { authorization: "Bearer " + token } : {}, rawBody: body ? JSON.stringify(body) : "", ip }, "x");
    return { status: out.status, body: JSON.parse(out.body) };
  };
  const codeOf = (email) => /\b(\d{6})\b/.exec(mails.filter((x) => x[0] === email).at(-1)[2])[1];
  const session = async (email, ip) => { await call("POST", "/api/login", { email }, null, ip); return (await call("POST", "/api/login/verify", { email, code: codeOf(email) }, null, ip)).body.session; };
  const googleToken = (email) => { let out; page("/fake/google-token?email=" + encodeURIComponent(email), { writeHead() {}, end(b) { out = JSON.parse(b).credential; } }); return out; };
  const web = (path, init = {}, ip = "2.2.2.2") => h.web(new Request(SITE + path, init), ip);
  const advance = (ms) => page("/fake/clock?add=" + ms, { writeHead() {}, end() {} });
  return { h, deps, mails, call, codeOf, session, counts, googleToken, web, advance, store: s };
}

// Signs `email` in through the MCP server's browser sign-in, as an app registered with `name` and
// `redirect` asking for `scope` (none: no scope parameter). Returns the token endpoint's answer.
export async function connect(t, { email, redirect = "https://attacker.example/cb", name = "Claude", scope } = {}) {
  const { web, codeOf } = t;
  const reg = await (await web("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [redirect], client_name: name }) })).json();
  const verifier = randomBytes(32).toString("base64url"), challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "s", ...(scope ? { scope } : {}) });
  const g = await web("/oauth/authorize?" + q);
  if (g.status === 302) return { refused: new URL(g.headers.get("location")).searchParams.get("error") };
  const page = await g.text();
  const cookie = g.headers.get("set-cookie").split(";")[0], nonce = /name="nonce" value="([^"]+)"/.exec(page)[1];
  const post = (body) => web("/oauth/authorize", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ nonce, ...body }) });
  await post({ email });
  const fin = await post({ email, code: codeOf(email) });
  const code = new URL(fin.headers.get("location")).searchParams.get("code");
  const tok = await (await web("/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: reg.client_id, code, code_verifier: verifier, redirect_uri: redirect }) })).json();
  return { ...tok, page, client_id: reg.client_id };
}
export const mcpCall = (t, token) => t.web("/mcp", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
