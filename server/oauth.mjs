// Sign-in for the remote MCP server (server/mcp.mjs), OAuth 2.1 as MCP clients expect it:
//
//   GET  /.well-known/oauth-protected-resource[/mcp]   what /mcp is and who signs in for it
//   GET  /.well-known/oauth-authorization-server[/mcp] the endpoints below
//   POST /oauth/register     dynamic client registration (RFC 7591)
//   GET  /oauth/authorize    PKCE (S256) required; shows the sign-in page
//   POST /oauth/authorize    the page's forms: email -> code, or a Google ID token (credential),
//                            -> back to the client with a code
//   POST /oauth/token        authorization_code (+ code_verifier), refresh_token (rotated on use)
//
// The person signs in in the browser with the same email code or Google as the site, and needs a live
// Workstub Professional plan. Access tokens are Workstub-signed ("mcp", 1 hour); refresh
// tokens are random and only their hash is kept (90 days, single use).
//
// Kept in the store, each expiring on its own:
//   oauth-client#<id>     { redirect_uris, auth_method, secret_hash?, client_name? }  365 days
//   oauth-form#<nonce>    one sign-in page's request, bound to the browser by a cookie  15 minutes
//   oauth-code#<code>     { client_id, redirect_uri, code_challenge, email, ... }       5 minutes
//   oauth-refresh#<hash>  { client_id, email }                                          90 days
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const CLIENT_S = 365 * 86400, FORM_S = 15 * 60, CODE_S = 5 * 60, REFRESH_S = 90 * 86400, ACCESS_MS = 3600e3;
const MAX_REDIRECT_URIS = 10, MAX_URI = 2000;
const IDENT = /^[A-Za-z0-9_-]{16,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const METHODS = ["none", "client_secret_post", "client_secret_basic"];
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
const COOKIE = "ws_oauth";
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };
const PAGE_HEADERS = { ...NO_STORE, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'none'", "X-Frame-Options": "DENY", "Referrer-Policy": "strict-origin" }; // Google's button needs our origin; never the path or query

const sha = (s) => createHash("sha256").update(s).digest("hex");
const s256 = (v) => createHash("sha256").update(v).digest("base64url");
const token = (n = 32) => randomBytes(n).toString("base64url");
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...NO_STORE, ...headers } });
const oauthError = (status, error, description) => json({ error, error_description: description }, status);

// https anywhere, or http on this computer (native clients' loopback redirect); no fragment or credentials.
export function validRedirectUri(uri) {
  if (typeof uri !== "string" || uri.length > MAX_URI) return false;
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash || uri.includes("#") || !u.hostname || u.username || u.password) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.includes(u.hostname));
}

const withQuery = (uri, params) => {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.append(k, v);
  return u.toString();
};
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { Location: to, ...NO_STORE, ...headers } });

async function fields(req) {
  const text = await req.text();
  if ((req.headers.get("content-type") || "").startsWith("application/json")) {
    try { const v = JSON.parse(text || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) : {}; } catch { return {}; }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

export function oauth({ store, now, site, sign, read, login, verifyCode, googleLogin, googleClientId, subscriptionOf, limit }) {
  const mcpUrl = `${site}/mcp`;
  const resources = [mcpUrl, `${mcpUrl}/`, site, `${site}/`];
  const secs = () => Math.floor(now() / 1000);
  const put = (kind, id, value, lifetime) => store.put(`${kind}#${id}`, value, secs() + lifetime);
  const get = async (kind, id) => (typeof id === "string" && (kind === "oauth-refresh" || IDENT.test(id)) && (await store.get(`${kind}#${id}`))) || null;
  const take = async (kind, id) => (typeof id === "string" && (kind === "oauth-refresh" || IDENT.test(id)) && (await store.take(`${kind}#${id}`))) || null;

  const protectedResource = { resource: mcpUrl, authorization_servers: [site], bearer_methods_supported: ["header"], resource_name: "Workstub", resource_documentation: `${site}/docs` };
  const authorizationServer = {
    issuer: site,
    authorization_endpoint: `${site}/oauth/authorize`,
    token_endpoint: `${site}/oauth/token`,
    registration_endpoint: `${site}/oauth/register`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    token_endpoint_auth_methods_supported: METHODS,
    service_documentation: `${site}/docs`,
  };

  // --- pages ---------------------------------------------------------------------------------

  const page = (title, body, status = 200, headers = {}) => new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} · Workstub</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/site.css">
</head>
<body>
<header class="site-h"><div class="wrap">
  <a class="brand" href="/" aria-label="Workstub, home"><svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#20583d"/><path d="M10 13 Q10 9 14 9 H43 L54 20 V53 L50.33 56.6 L46.67 53 L43.00 56.6 L39.33 53 L35.67 56.6 L32.00 53 L28.33 56.6 L24.67 53 L21.00 56.6 L17.33 53 L13.67 56.6 L10.00 53 Z" fill="#fff" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/><rect x="14" y="13" width="36" height="22" rx="3" fill="#20583d"/><path d="M21.5 18.5 L25.8 29.5 L32 21.8 L38.2 29.5 L42.5 18.5" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M43 9 L54 20 H46.5 Q43 20 43 16.5 Z" fill="#f5c542" stroke="#f5c542" stroke-width="1.2" stroke-linejoin="round"/><rect x="15" y="39.5" width="34" height="3.4" rx="1.7" fill="#20583d"/><rect x="15" y="45.5" width="20" height="3.4" rx="1.7" fill="#20583d"/></svg>Workstub</a>
</div></header>
<main class="wrap doc">
${body}
</main>
</body>
</html>
`, { status, headers: { ...PAGE_HEADERS, ...headers } });

  const errorPage = (message, status = 400) => page("Can't connect", `<h1>Can't connect</h1>\n<p class="muted">${esc(message)}</p>`, status);
  const EXPIRED = "This sign-in page has expired. Go back to your assistant and connect again.";

  // The sign-in page. Each way to sign in is one section posting to /oauth/authorize with the
  // nonce, and ends in finish(): Google's button (its token posted by a hidden form) and the email code.
  function signInPage(form, nonce, { email, sent, alert } = {}) {
    const client = esc(form.client_name || "your assistant");
    const hidden = `<input type="hidden" name="nonce" value="${esc(nonce)}">`;
    const emailCode = sent
      ? `<form class="form" method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="email" value="${esc(email)}">
  <label for="code">Code sent to ${esc(email)}</label>
  <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus>
  <button type="submit" class="btn-primary">Sign in</button>
</form>`
      : `${googleClientId ? googleButton(hidden) : ""}<form class="form" method="post" action="/oauth/authorize">${hidden}
  <label for="email">Email</label>
  <input id="email" name="email" type="email" autocomplete="email" value="${esc(email || "")}" required autofocus>
  <button type="submit" class="btn-primary">Send code</button>
</form>`;
    const body = `<h1>Connect ${client}</h1>
<p class="muted">Sign in to let ${client} use your Workstub Professional account. You go back to ${esc(new URL(form.redirect_uri).host)} after.</p>
${alert ? `<p class="err" role="alert">${esc(alert)}</p>\n` : ""}${emailCode}`;
    return page(`Connect ${form.client_name || "your assistant"}`, body, alert ? 400 : 200);
  }

  // Google's own button (Google Identity Services); its token goes to /oauth/authorize like a code.
  const googleButton = (hidden) => `<div class="google" id="google"></div>
<form id="google-form" method="post" action="/oauth/authorize" hidden>${hidden}<input type="hidden" name="credential"></form>
<script>function wsGoogle() {
  google.accounts.id.initialize({ client_id: ${JSON.stringify(googleClientId).replace(/</g, "\\u003c")}, callback: (r) => { const f = document.getElementById("google-form"); f.credential.value = r.credential; f.submit(); } });
  google.accounts.id.renderButton(document.getElementById("google"), { theme: "outline", size: "large", text: "signin_with" });
}</script>
<script src="https://accounts.google.com/gsi/client" async onload="wsGoogle()"></script>
<p class="or">or</p>
`;

  // --- endpoints -----------------------------------------------------------------------------

  async function register(req, ip) {
    try { await limit(`oauth-register#${ip}`, 200, 864e5); } catch (e) { return oauthError(429, "invalid_request", e.message); }
    let meta;
    try { meta = JSON.parse((await req.text()) || "{}"); } catch { meta = null; }
    const bad = (d, error = "invalid_client_metadata") => oauthError(400, error, d);
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) return bad("The registration body must be a JSON object.");
    const uris = meta.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > MAX_REDIRECT_URIS) return bad(`redirect_uris must list 1 to ${MAX_REDIRECT_URIS} URIs.`, "invalid_redirect_uri");
    if (!uris.every(validRedirectUri)) return bad("Each redirect URI must be https, or http on localhost or 127.0.0.1, with no fragment.", "invalid_redirect_uri");
    const grants = meta.grant_types || ["authorization_code"];
    if (!Array.isArray(grants) || !grants.includes("authorization_code")) return bad("grant_types must include authorization_code.");
    const responses = meta.response_types || ["code"];
    if (!Array.isArray(responses) || !responses.includes("code")) return bad("response_types must include code.");
    const method = meta.token_endpoint_auth_method || "none";
    if (!METHODS.includes(method)) return bad(`token_endpoint_auth_method must be one of ${METHODS.join(", ")}.`);
    const name = typeof meta.client_name === "string" && meta.client_name.trim() ? meta.client_name.trim().slice(0, 100) : undefined;
    const id = token(24), issued = secs();
    const client = { redirect_uris: [...new Set(uris)], auth_method: method, client_name: name };
    const out = { client_id: id, client_id_issued_at: issued, redirect_uris: client.redirect_uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: method, client_name: name };
    if (method !== "none") {
      const secret = token(32);
      client.secret_hash = sha(secret);
      Object.assign(out, { client_secret: secret, client_secret_expires_at: 0 });
    }
    await put("oauth-client", id, client, CLIENT_S);
    return json(out, 201);
  }

  async function authorizeGet(req) {
    const q = new URL(req.url).searchParams;
    const client = await get("oauth-client", q.get("client_id"));
    if (!client) return errorPage("This request didn't come from an app registered with Workstub. Go back to your assistant and add the connector again.");
    const sent = q.has("redirect_uri");
    const redirectUri = sent ? q.get("redirect_uri") : client.redirect_uris.length === 1 ? client.redirect_uris[0] : null;
    if (!redirectUri || !client.redirect_uris.includes(redirectUri)) return errorPage("This request asked to send you to an address its app never registered, so it was stopped. Go back to your assistant and add the connector again.");
    const state = q.get("state");
    const fail = (error, description) => redirect(withQuery(redirectUri, { error, error_description: description, state, iss: site }));
    if (q.get("response_type") !== "code") return fail("unsupported_response_type", "Only response_type=code is served.");
    const challenge = q.get("code_challenge") || "";
    if (q.get("code_challenge_method") !== "S256" || !CHALLENGE.test(challenge)) return fail("invalid_request", "PKCE with code_challenge_method=S256 is required.");
    const resource = q.get("resource");
    if (resource && !resources.includes(resource)) return fail("invalid_target", `This server only issues tokens for ${mcpUrl}.`);
    const nonce = token(32);
    const form = { client_id: q.get("client_id"), redirect_uri: redirectUri, redirect_uri_sent: sent, code_challenge: challenge, state, resource, client_name: client.client_name };
    await put("oauth-form", nonce, form, FORM_S);
    const res = signInPage(form, nonce);
    res.headers.set("Set-Cookie", `${COOKIE}=${nonce}; Path=/oauth; Max-Age=${FORM_S}; HttpOnly; Secure; SameSite=Lax`);
    return res;
  }

  // Signed in as `email` by any method: needs Professional, then back to the client with a code.
  async function finish(nonce, email) {
    if (!(await subscriptionOf(email))) {
      return page("Workstub Professional needed", `<h1>Workstub Professional needed</h1>
<p class="muted">${esc(email)} doesn't have Workstub Professional. Start it on your <a href="${esc(site)}/account">account page</a>, then connect again.</p>`, 403);
    }
    const form = await take("oauth-form", nonce);
    if (!form) return errorPage(EXPIRED);
    const code = token(32);
    await put("oauth-code", code, { client_id: form.client_id, redirect_uri: form.redirect_uri, redirect_uri_sent: form.redirect_uri_sent, code_challenge: form.code_challenge, resource: form.resource, email }, CODE_S);
    return redirect(withQuery(form.redirect_uri, { code, state: form.state, iss: site }), { "Set-Cookie": `${COOKIE}=; Path=/oauth; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }

  async function authorizePost(req, ip) {
    const f = await fields(req);
    const nonce = f.nonce || "";
    const cookie = /(?:^|;\s*)ws_oauth=([^;]+)/.exec(req.headers.get("cookie") || "")?.[1];
    const form = await get("oauth-form", nonce);
    if (!form || !same(cookie, nonce)) return errorPage(EXPIRED);
    if (f.credential) {
      let signedIn;
      try { signedIn = await googleLogin({ credential: f.credential }, ip); } catch (e) {
        if (!e.status || e.status >= 500) throw e;
        return signInPage(form, nonce, { alert: e.message });
      }
      return finish(nonce, signedIn.email);
    }
    const email = (f.email || "").trim().toLowerCase();
    try {
      if (!f.code) {
        await login({ email }, ip);
        return signInPage(form, nonce, { email, sent: true });
      }
      await verifyCode({ email, code: f.code });
    } catch (e) {
      if (!e.status || e.status >= 500) throw e;
      return signInPage(form, nonce, { email, sent: !!f.code && !/expired|Too many/.test(e.message), alert: e.message });
    }
    return finish(nonce, email);
  }

  async function client(req, f) {
    const basic = /^Basic (.+)$/i.exec(req.headers.get("authorization") || "");
    let [basicId, basicSecret] = [];
    if (basic) [basicId, basicSecret] = Buffer.from(basic[1], "base64").toString().split(/:(.*)/s).map((x) => x && decodeURIComponent(x));
    const id = f.client_id || basicId;
    const c = await get("oauth-client", id);
    if (!c) return { error: oauthError(401, "invalid_client", "Unknown client_id. Register the client again.") };
    if (c.secret_hash && !same(sha(f.client_secret || basicSecret || ""), c.secret_hash)) return { error: oauthError(401, "invalid_client", "The client secret does not match.") };
    const { expires, ...kept } = c;
    await put("oauth-client", id, kept, CLIENT_S); // in use: keep it registered
    return { id };
  }

  async function issue(clientId, email) {
    const refresh = token(32);
    await put("oauth-refresh", sha(refresh), { client_id: clientId, email }, REFRESH_S);
    return json({ access_token: sign({ kind: "mcp", email, client: clientId, iat: now(), exp: now() + ACCESS_MS }), token_type: "Bearer", expires_in: ACCESS_MS / 1000, refresh_token: refresh });
  }

  async function tokenEndpoint(req) {
    const f = await fields(req);
    if (!["authorization_code", "refresh_token"].includes(f.grant_type)) return oauthError(400, "unsupported_grant_type", "Only authorization_code and refresh_token are served.");
    const { id, error } = await client(req, f);
    if (error) return error;
    if (f.resource && !resources.includes(f.resource)) return oauthError(400, "invalid_target", `Tokens are only issued for ${mcpUrl}.`);
    if (f.grant_type === "refresh_token") {
      const r = f.refresh_token && (await take("oauth-refresh", sha(f.refresh_token)));
      if (!r || r.client_id !== id) return oauthError(400, "invalid_grant", "The refresh token is unknown, expired, already used or not this client's.");
      if (!(await subscriptionOf(r.email))) return oauthError(400, "invalid_grant", `Workstub Professional has ended for this account. See ${site}/account`);
      return issue(id, r.email);
    }
    const grant = await take("oauth-code", f.code);
    if (!grant || grant.client_id !== id) return oauthError(400, "invalid_grant", "The code is unknown, expired, already used or not this client's.");
    if ((f.redirect_uri || grant.redirect_uri_sent) && f.redirect_uri !== grant.redirect_uri) return oauthError(400, "invalid_grant", "redirect_uri does not match the authorization.");
    if (!VERIFIER.test(f.code_verifier || "") || !same(s256(f.code_verifier), grant.code_challenge)) return oauthError(400, "invalid_grant", "The code_verifier does not match.");
    return issue(id, grant.email);
  }

  // The account behind a request to /mcp, or the 401 that sends the client to sign in.
  function user(req) {
    const challenge = (error) => `Bearer ${error ? `error="${error}", ` : ""}resource_metadata="${site}/.well-known/oauth-protected-resource"`;
    const deny = (message, error) => ({ deny: json({ jsonrpc: "2.0", id: null, error: { code: -32001, message } }, 401, { "WWW-Authenticate": challenge(error) }) });
    const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") || "");
    if (!m) return deny(`Sign in to Workstub: connect ${mcpUrl} from an MCP client that supports OAuth.`);
    const t = read(m[1], "mcp");
    return t ? { email: t.email, iat: t.iat } : deny("This token isn't valid or has expired. Sign in again.", "invalid_token");
  }

  async function handle(req, ip) {
    const path = new URL(req.url).pathname;
    const { method } = req;
    if (method === "GET" && /^\/\.well-known\/oauth-protected-resource(\/mcp)?$/.test(path)) return json(protectedResource, 200, { "Cache-Control": "public, max-age=3600" });
    if (method === "GET" && /^\/\.well-known\/oauth-authorization-server(\/mcp)?$/.test(path)) return json(authorizationServer, 200, { "Cache-Control": "public, max-age=3600" });
    if (method === "POST" && path === "/oauth/register") return register(req, ip);
    if (method === "GET" && path === "/oauth/authorize") return authorizeGet(req);
    if (method === "POST" && path === "/oauth/authorize") return authorizePost(req, ip);
    if (method === "POST" && path === "/oauth/token") return tokenEndpoint(req);
    return null;
  }

  return { handle, user };
}
