// The remote MCP server (workstub.dev/mcp) the way an MCP client uses it: register, send the
// person to the sign-in page, sign in with the emailed code, swap the code for tokens, refresh,
// then call tools over Streamable HTTP with the official SDK client.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { checkSeal } from "../../site/seal.js";
import { startServer } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const REDIRECT = "http://127.0.0.1:7777/callback";
const form = (o) => new URLSearchParams(o).toString();
const post = (path, body, type = "application/x-www-form-urlencoded", headers = {}) =>
  fetch(server.url + path, { method: "POST", redirect: "manual", headers: { "Content-Type": type, ...headers }, body: typeof body === "string" ? body : form(body) });
const code = async (email) => (await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json()).code;
const pkce = () => { const verifier = randomBytes(32).toString("base64url"); return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") }; };

async function register(redirect_uris = [REDIRECT]) {
  return post("/oauth/register", JSON.stringify({ redirect_uris, client_name: "Test Agent" }), "application/json");
}

// The browser side: open the authorize URL, sign in with the email code. Returns the last response.
async function signInPage(clientId, challenge, email, state = "s1") {
  const q = form({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state, resource: server.url + "/mcp" });
  const page = await fetch(`${server.url}/oauth/authorize?${q}`, { redirect: "manual" });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Connect “Test Agent”/);
  assert.match(html, /href="\/site\.css"/);
  const nonce = /name="nonce" value="([^"]+)"/.exec(html)[1];
  const cookie = page.headers.get("set-cookie").split(";")[0];
  const sent = await post("/oauth/authorize", { nonce, email }, undefined, { Cookie: cookie });
  assert.match(await sent.text(), /Code sent to/);
  return post("/oauth/authorize", { nonce, email, code: await code(email) }, undefined, { Cookie: cookie });
}

async function authorize(clientId, email) {
  const { verifier, challenge } = pkce();
  const res = await signInPage(clientId, challenge, email);
  assert.equal(res.status, 302, await res.text());
  const back = new URL(res.headers.get("location"));
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get("state"), "s1");
  assert.equal(back.searchParams.get("iss"), server.url);
  return { code: back.searchParams.get("code"), verifier };
}

const token = async (fields) => { const r = await post("/oauth/token", fields); return { status: r.status, body: await r.json() }; };

// A Workstub Professional account with one client, through the site's API.
async function professional(email) {
  await server.api("POST", "/api/login", { email });
  const { session } = (await server.api("POST", "/api/login/verify", { email, code: await code(email) })).body;
  const { url } = (await server.api("POST", "/api/checkout", { plan: "pro" }, session)).body;
  assert.equal((await fetch(url, { redirect: "manual" })).status, 303);
  const plan = (await server.api("GET", "/api/plan", null, session)).body.token;
  assert.equal((await server.api("PUT", "/v1/clients/northwind", { rate: 110 }, plan)).status, 200);
  return session;
}

test("an MCP client signs in through the browser, refreshes its token, and uses the tools on a Professional account", async () => {
  const email = "mia@example.com";
  await professional(email);

  // Discovery: /mcp without a token points to the metadata, which points to the endpoints.
  const anon = await post("/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), "application/json");
  assert.equal(anon.status, 401);
  assert.equal(anon.headers.get("www-authenticate"), `Bearer resource_metadata="${server.url}/.well-known/oauth-protected-resource"`);
  for (const p of ["", "/mcp"]) {
    const meta = await (await fetch(`${server.url}/.well-known/oauth-protected-resource${p}`)).json();
    assert.deepEqual(meta.authorization_servers, [server.url]);
    assert.equal(meta.resource, server.url + "/mcp");
    const as = await (await fetch(`${server.url}/.well-known/oauth-authorization-server${p}`)).json();
    assert.equal(as.token_endpoint, server.url + "/oauth/token");
    assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  }

  // Registration refuses redirects that could leak the code.
  for (const bad of [["http://example.com/cb"], ["https://example.com/cb#x"], ["javascript:alert(1)"], []]) {
    const r = await register(bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal((await r.json()).error, "invalid_redirect_uri");
  }
  const client = await (await register()).json();
  assert.ok(client.client_id);
  const authUrl = (o) => `${server.url}/oauth/authorize?${form({ response_type: "code", client_id: client.client_id, code_challenge: pkce().challenge, code_challenge_method: "S256", ...o })}`;
  const unregistered = await fetch(authUrl({ redirect_uri: "https://evil.example/cb" }), { redirect: "manual" });
  assert.equal(unregistered.status, 400);
  assert.match(await unregistered.text(), /never registered/);
  const noPkce = await fetch(authUrl({ redirect_uri: REDIRECT, code_challenge_method: "plain" }), { redirect: "manual" });
  assert.equal(noPkce.status, 302);
  assert.equal(new URL(noPkce.headers.get("location")).searchParams.get("error"), "invalid_request");

  // A wrong verifier fails, and the code is spent.
  const first = await authorize(client.client_id, email);
  const wrong = await token({ grant_type: "authorization_code", client_id: client.client_id, code: first.code, redirect_uri: REDIRECT, code_verifier: pkce().verifier });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error, "invalid_grant");
  assert.equal((await token({ grant_type: "authorization_code", client_id: client.client_id, code: first.code, redirect_uri: REDIRECT, code_verifier: first.verifier })).status, 400);

  const { code: c, verifier } = await authorize(client.client_id, email);
  const issued = await token({ grant_type: "authorization_code", client_id: client.client_id, code: c, redirect_uri: REDIRECT, code_verifier: verifier });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.body.token_type, "Bearer");
  assert.equal(issued.body.expires_in, 3600);
  assert.equal((await token({ grant_type: "authorization_code", client_id: client.client_id, code: c, redirect_uri: REDIRECT, code_verifier: verifier })).status, 400, "a code works once");

  // Refresh rotates: the new refresh token works, the old one doesn't.
  const refreshed = await token({ grant_type: "refresh_token", client_id: client.client_id, refresh_token: issued.body.refresh_token });
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  assert.notEqual(refreshed.body.refresh_token, issued.body.refresh_token);
  const reused = await token({ grant_type: "refresh_token", client_id: client.client_id, refresh_token: issued.body.refresh_token });
  assert.equal(reused.status, 400);
  assert.equal(reused.body.error, "invalid_grant");
  const bogus = await post("/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), "application/json", { Authorization: "Bearer nope" });
  assert.equal(bogus.status, 401);
  assert.match(bogus.headers.get("www-authenticate"), /error="invalid_token"/);

  // The tools, through the SDK's client.
  const mcp = new Client({ name: "test", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(server.url + "/mcp"), { requestInit: { headers: { Authorization: "Bearer " + refreshed.body.access_token } } }));
  const names = (await mcp.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["add_entry", "add_payment_method", "add_unpaid_time", "analytics", "delete_all_chats", "delete_chat", "delete_client", "delete_entry", "earnings", "get_settings", "list_chats", "list_clients", "list_documents", "list_entries", "list_payment_methods", "list_unpaid_time", "make_documents", "mark_billed", "preview_documents", "reissue_invoice", "remove_payment_method", "remove_unpaid_time", "report_problem", "set_computer", "unmark_billed", "update_client", "update_entry", "update_payment_method", "update_settings"]);
  const call = async (name, args = {}) => {
    const r = await mcp.callTool({ name, arguments: args });
    assert.ok(!r.isError, `${name}: ${r.content[0]?.text}`);
    return r;
  };
  const body = async (name, args) => JSON.parse((await call(name, args)).content[0].text);

  assert.equal((await body("list_clients")).clients[0].name, "northwind");
  const updated = await body("update_client", { name: "northwind", locale: "fr-CA", contact: "Claire Dubé", paymentTermsDays: 45, cycle: "week", sendDaysBefore: 2 });
  assert.deepEqual([updated.locale, updated.contact, updated.paymentTermsDays, updated.cycle, updated.sendDaysBefore], ["fr-CA", "Claire Dubé", 45, "week", 2]);
  assert.ok((await mcp.callTool({ name: "update_client", arguments: { name: "northwind", cc: ["ap@northwind.test"] } })).isError || !("cc" in (await body("list_clients")).clients[0]), "no cc: Workstub never writes to clients");
  assert.ok((await mcp.callTool({ name: "update_client", arguments: { name: "northwind", locale: "klingon" } })).isError);
  await call("update_client", { name: "northwind", locale: null });
  await call("update_settings", { name: "Mia Chen", currency: "CAD" });
  assert.equal((await body("get_settings")).name, "Mia Chen");
  const day = server.now().toLocaleDateString("en-CA");
  const added = await body("add_entry", { client: "northwind", date: day, hours: 2, description: "Migrated billing" });
  assert.match(added.key, /^m_/);
  const other = await body("add_entry", { client: "northwind", date: day, hours: 1, description: "Left out" });
  await call("update_entry", { key: added.key, hours: 2.5, description: "Migrated billing to v2" });
  const listed = (await body("list_entries", { from: day, to: day, client: "northwind" })).entries;
  assert.equal(listed.find((e) => e.key === added.key).hours, 2.5);
  assert.equal(listed.find((e) => e.key === added.key).description, "Migrated billing to v2");
  assert.equal((await body("preview_documents", { client: "northwind", from: day, to: day, exclude: [other.key] })).entries.length, 1);
  await call("delete_entry", { key: other.key });
  const failed = await mcp.callTool({ name: "delete_entry", arguments: { key: other.key } });
  assert.ok(failed.isError);
  assert.match(failed.content[0].text, /no such entry/);

  const made = await call("make_documents", { client: "northwind", from: day, to: day, make: ["invoice", "timesheet"] });
  const doc = JSON.parse(made.content[0].text);
  assert.ok(doc.number, "the invoice is numbered");
  assert.equal(doc.alreadyInvoiced, 0);
  // Invoiced: listed by status, and locked.
  assert.deepEqual((await body("list_entries", { from: day, to: day, client: "northwind", status: "invoiced" })).entries.map((e) => [e.key, e.invoice.number]), [[added.key, doc.number]]);
  assert.deepEqual((await body("list_entries", { from: day, to: day, client: "northwind", status: "billable" })).entries, []);
  const locked = await mcp.callTool({ name: "update_entry", arguments: { key: added.key, hours: 3 } });
  assert.ok(locked.isError);
  assert.match(locked.content[0].text, new RegExp(`This work is on invoice ${doc.number}\\.`));
  const files = made.content.filter((c) => c.type === "resource").map((c) => c.resource);
  assert.deepEqual(files.map((f) => f.mimeType).sort(), ["application/json", "application/pdf", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
  const pdf = Buffer.from(files.find((f) => f.mimeType === "application/pdf").blob, "base64");
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  const proof = await checkSeal(pdf, server.pub);
  assert.equal(proof.status, "valid");
  assert.ok(!(await checkSeal(pdf, "FeWte-X2w9Q9SQHHR9vE0P6PyTs2HScGTG4oEd-dKJ0")).status.startsWith("valid"), "checked against this server's key");

  // Reissued through the agent: the same number, a new proof, listed as reissued, not emailed.
  const before = (await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json()).length;
  const re = await call("reissue_invoice", { id: doc.id });
  const again = JSON.parse(re.content[0].text);
  assert.deepEqual([again.number, again.reissues, again.sent], [doc.number, doc.id, undefined]);
  const rePdf = Buffer.from(re.content.find((c) => c.type === "resource" && c.resource.mimeType === "application/pdf").resource.blob, "base64");
  assert.equal((await checkSeal(rePdf, server.pub)).status, "valid", "its proof checks");
  assert.equal((await body("list_documents", {})).documents[0].reissues, doc.id);
  assert.equal((await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json()).length, before, "nothing emailed");

  // Made and emailed: to the account only, never to the client.
  assert.ok((await mcp.callTool({ name: "make_documents", arguments: { client: "northwind", from: day, to: day, make: ["timesheet"], send: "client" } })).isError);
  const mailed = JSON.parse((await call("make_documents", { client: "northwind", from: day, to: day, make: ["timesheet"], send: "me" })).content[0].text);
  assert.equal(mailed.sent.to, email);
  const got = await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json();
  assert.match(got.subject, /^northwind · /);
  assert.match(got.attachments[0].name, /^timesheet-.*\.xlsx$/);
  const numbers = await body("analytics", { from: day, to: day });
  assert.equal(numbers.clients.find((c) => c.client === "northwind").hours, 2.5);
  await mcp.close();
});

test("a free account connects and uses the tools; making documents is refused, previews are not", async () => {
  const email = "free@example.com";
  const client = await (await register()).json();
  const { code: c, verifier } = await authorize(client.client_id, email);
  const issued = await token({ grant_type: "authorization_code", client_id: client.client_id, code: c, redirect_uri: REDIRECT, code_verifier: verifier });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const mcp = new Client({ name: "test", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(server.url + "/mcp"), { requestInit: { headers: { Authorization: "Bearer " + issued.body.access_token } } }));
  const body = async (name, args = {}) => { const r = await mcp.callTool({ name, arguments: args }); assert.ok(!r.isError, `${name}: ${r.content[0]?.text}`); return JSON.parse(r.content[0].text); };
  await body("update_client", { name: "acme", rate: 100 });
  const day = server.now().toLocaleDateString("en-CA");
  await body("add_entry", { client: "acme", date: day, hours: 1.5, description: "Planning call" });
  assert.equal((await body("preview_documents", { client: "acme", from: day, to: day })).hours, 1.5);
  // Previews as files: PDFs marked PREVIEW, with no proof, to look at.
  const shown = await mcp.callTool({ name: "preview_documents", arguments: { client: "acme", from: day, to: day, make: ["invoice"], files: true } });
  assert.ok(!shown.isError, shown.content[0]?.text);
  assert.equal(JSON.parse(shown.content[0].text).hours, 1.5);
  const pdf = Buffer.from(shown.content[1].resource.blob, "base64");
  assert.equal(shown.content[1].resource.mimeType, "application/pdf");
  assert.match(shown.content[1].resource.uri, /^workstub:\/\/previews\/invoice-preview/);
  assert.equal((await checkSeal(pdf, server.pub)).status, "none");
  const earned = (await body("earnings", { client: "acme" })).clients[0];
  assert.deepEqual([earned.today.billable, earned.today.amount, earned.cycle.unbilled.amount], [1.5, 150, 150]);
  const made = await mcp.callTool({ name: "make_documents", arguments: { client: "acme", from: day, to: day } });
  assert.ok(made.isError);
  // Not a bare refusal: what the work comes to, and where to upgrade, in words to show the user.
  assert.match(made.content[0].text, /acme · \w{3} \d+, 20\d\d — 1\.5 billable hours · \$150\.00 ready to invoice\. Your paperwork is ready: upgrade to Professional \(US\$19\/month, cancel anytime\) to make the invoice and timesheet\. Your records stay yours\. → http\S+\/fake\/checkout\?id=\S+/);
  assert.doesNotMatch(made.content[0].text, /trial/i);
  // A refresh keeps working without a plan.
  assert.equal((await token({ grant_type: "refresh_token", client_id: client.client_id, refresh_token: issued.body.refresh_token })).status, 200);
  await mcp.close();
});

test("deleting the account stops an MCP token at once", async () => {
  const email = "gone@example.com";
  const session = await professional(email);
  const client = await (await register()).json();
  const { code: c, verifier } = await authorize(client.client_id, email);
  const { access_token, refresh_token } = (await token({ grant_type: "authorization_code", client_id: client.client_id, code: c, redirect_uri: REDIRECT, code_verifier: verifier })).body;
  const list = () => post("/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), "application/json", { Authorization: `Bearer ${access_token}`, Accept: "application/json, text/event-stream" });
  assert.equal((await list()).status, 200);
  assert.equal((await server.api("POST", "/api/account/delete", { confirm: email }, session)).status, 200);
  assert.equal((await list()).status, 401);
  const refreshed = await token({ grant_type: "refresh_token", client_id: client.client_id, refresh_token });
  assert.equal(refreshed.status, 400, "a refresh token from before the deletion doesn't bring it back");
  assert.equal(refreshed.body.error, "invalid_grant");
});

test("chat backups through MCP: listed, and deleted one or all only once the user confirms; no plan needed", async () => {
  const email = "chats-mcp@example.com";
  const session = await professional(email);
  const plan = (await server.api("GET", "/api/plan", null, session)).body.token;
  const device = { id: "mcp-test-device", public: "A".repeat(43) };
  for (const id of ["claude-code-m1", "claude-code-m2", "claude-code-m3"]) {
    const r = await server.api("POST", "/api/sync/chat", { device, keyfp: "0123456789abcdef", session: id, blob: "AAAA" }, plan);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  // Professional ends: deleting your own chats still works.
  const manage = (await server.api("POST", "/api/portal", null, session)).body.url;
  assert.equal((await fetch(manage, { redirect: "manual" })).status, 303);

  const client = await (await register()).json();
  const { code: c, verifier } = await authorize(client.client_id, email);
  const issued = await token({ grant_type: "authorization_code", client_id: client.client_id, code: c, redirect_uri: REDIRECT, code_verifier: verifier });
  const mcp = new Client({ name: "test", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(server.url + "/mcp"), { requestInit: { headers: { Authorization: "Bearer " + issued.body.access_token } } }));
  const tools = Object.fromEntries((await mcp.listTools()).tools.map((t) => [t.name, t]));
  assert.equal(tools.list_chats.annotations.readOnlyHint, true);
  assert.equal(tools.delete_chat.annotations.destructiveHint, true);
  assert.equal(tools.delete_all_chats.annotations.destructiveHint, true);
  const body = async (name, args = {}) => { const r = await mcp.callTool({ name, arguments: args }); assert.ok(!r.isError, `${name}: ${r.content[0]?.text}`); return JSON.parse(r.content[0].text); };
  const sessions = async () => (await body("list_chats")).chats.map((x) => x.session).sort();
  assert.deepEqual(await sessions(), ["claude-code-m1", "claude-code-m2", "claude-code-m3"]);

  // Without confirm: what would be deleted, and nothing is.
  const asked = await body("delete_chat", { session: "claude-code-m1" });
  assert.equal(asked.deleted, undefined);
  assert.match(asked.confirm, /ask the user/i);
  assert.equal(asked.chat.session, "claude-code-m1");
  assert.equal((await body("delete_chat", { session: "claude-code-m1", confirm: true })).deleted, "claude-code-m1");
  assert.deepEqual(await sessions(), ["claude-code-m2", "claude-code-m3"]);
  const missing = await mcp.callTool({ name: "delete_chat", arguments: { session: "claude-code-m1", confirm: true } });
  assert.ok(missing.isError);
  assert.match(missing.content[0].text, /No such chat/);

  const all = await body("delete_all_chats");
  assert.equal(all.deleted, undefined);
  assert.equal(all.count, 2);
  assert.match(all.confirm, /ask the user/i);
  assert.deepEqual(await sessions(), ["claude-code-m2", "claude-code-m3"]);
  assert.equal((await body("delete_all_chats", { confirm: true })).deleted, 2);
  assert.deepEqual(await sessions(), []);
  await mcp.close();
});

// An MCP client signed in to this account (the browser sign-in, then the SDK's client).
async function connect(email) {
  const client = await (await register()).json();
  const { code: c, verifier } = await authorize(client.client_id, email);
  const issued = await token({ grant_type: "authorization_code", client_id: client.client_id, code: c, redirect_uri: REDIRECT, code_verifier: verifier });
  const mcp = new Client({ name: "test", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(server.url + "/mcp"), { requestInit: { headers: { Authorization: "Bearer " + issued.body.access_token } } }));
  const body = async (name, args = {}) => { const r = await mcp.callTool({ name, arguments: args }); assert.ok(!r.isError, `${name}: ${r.content[0]?.text}`); return JSON.parse(r.content[0].text); };
  return { mcp, body };
}

test("what the app does, the agent does: documents listed, a client deleted, amounts hidden and chats kept, as /v1 shows", async () => {
  const email = "parity@example.com";
  const session = await professional(email);
  const plan = (await server.api("GET", "/api/plan", null, session)).body.token;
  const v1 = async (path) => (await server.api("GET", path, null, plan)).body;
  const { mcp, body } = await connect(email);
  const tools = Object.fromEntries((await mcp.listTools()).tools.map((t) => [t.name, t]));

  // Documents: what was made, as the app's history lists it, emailed or not.
  assert.equal(tools.list_documents.annotations.readOnlyHint, true);
  assert.deepEqual(await body("list_documents"), { documents: [] });
  const day = server.now().toLocaleDateString("en-CA");
  await body("update_settings", { name: "Parity Co" });
  await body("add_entry", { client: "northwind", date: day, hours: 1, description: "Review" });
  await body("make_documents", { client: "northwind", from: day, to: day, make: ["invoice"] });
  await body("make_documents", { client: "northwind", from: day, to: day, make: ["invoice"], send: "me" });
  const listed = await body("list_documents");
  assert.deepEqual(listed, await v1("/v1/documents"));
  assert.equal(listed.documents.length, 2);
  assert.equal(listed.documents[0].sent.to, email, "newest first, with where it was emailed");
  assert.equal(listed.documents[0].number, listed.documents[1].number, "made again, the invoice keeps its number");

  // Preferences: hidden amounts and kept chats, as the app's Settings sets them.
  const set = await body("update_settings", { hideAmounts: true, keepChats: true });
  assert.deepEqual([set.hideAmounts, set.keepChats], [true, true]);
  const s = await v1("/v1/settings");
  assert.deepEqual([s.hideAmounts, s.keepChats], [true, true]);
  assert.equal((await v1("/v1/earnings")).clients[0].today.amount, null, "amounts hidden");
  await body("update_settings", { hideAmounts: false, keepChats: false });
  const off = await v1("/v1/settings");
  assert.deepEqual([off.hideAmounts, off.keepChats], [false, false]);

  // Clients: deleted, with its work kept.
  await body("update_client", { name: "acme" });
  assert.equal(tools.delete_client.annotations.destructiveHint, true);
  assert.deepEqual(await body("delete_client", { name: "acme" }), { deleted: "acme" });
  assert.deepEqual((await v1("/v1/clients")).clients.map((c) => c.name), ["northwind"]);
  const gone = await mcp.callTool({ name: "delete_client", arguments: { name: "acme" } });
  assert.ok(gone.isError);
  assert.match(gone.content[0].text, /no such client/);
  await mcp.close();
});

test("report_problem: the agent's report reaches the owner with the plugin's details, on a free account", async () => {
  const email = "mcp-report@example.com";
  const { mcp, body } = await connect(email);
  assert.deepEqual(await body("report_problem", { what: "Sync says the server answered 500.", pluginVersion: "0.6.15", os: "linux-x64", lastSyncError: "The server answered 500." }), { sent: true });
  const [m] = (await (await server.fake("/fake/pings")).json()).filter((x) => x.subject === "Workstub: problem report" && x.message.includes(`Reply to: ${email}\n`));
  for (const s of ["Sent from: the agent (MCP)", "Sync says the server answered 500.", "Plugin version: 0.6.15", "OS: linux-x64", "Last sync error: The server answered 500."]) assert.ok(m.message.includes(s), s);
  await mcp.close();
});
