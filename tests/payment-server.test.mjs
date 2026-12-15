// Payment details on the server (server/app.mjs, server/records.mjs, lib/api.mjs), as the app, a
// computer, a script and an agent reach them: write-only and masked, a recent sign-in to change
// them on the web, an email on every change, never synced, never in logs or email text, printed
// in full on the invoice's PDF only, deleted with the account. All values are made up.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { connect, make } from "./server.mjs";
import { api as bookApi } from "../lib/api.mjs";
import { mergeHeld } from "../lib/scope.mjs";
import { cleanConfig } from "../server/records.mjs";
import { Invalid } from "../lib/book.mjs";

const EMAIL = "maya@example.com";
const EFT = { type: "eft", country: "CA", institution: "999", transit: "12345", account: "1234567053", holder: "Jordan Sample" };
const ETRANSFER = { type: "etransfer", country: "CA", email: "pay.sample@example.com" };
const LINK = { type: "link", url: "https://buy.stripe.com/test_7sample" };
// What must never be seen outside the PDF.
const SECRETS = ["1234567053", "Jordan Sample", "12345", "pay.sample@example.com"];
const leaks = (x) => SECRETS.filter((s) => JSON.stringify(x).includes(s));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const pdfText = (b64) => execFileSync("pdftotext", ["-layout", "-", "-"], { input: Buffer.from(b64, "base64") }).toString().replace(/[\s\u00a0\u202f]+/g, " ");
const pro = (t, email = EMAIL) => t.deps.stripe.subs.push({ id: "sub_" + email, email, status: "active", plan: "pro", seats: 1, periodEnd: Date.now() + 31 * 864e5, lookupKey: "pro_month" });

// Calls a tool of the MCP server with an agent's token: the tool's answer (JSON) or its error.
async function tool(t, token, name, args = {}) {
  const r = await t.web("/mcp", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const { result } = await r.json();
  const text = result.content[0].text;
  if (result.isError) return { error: text };
  try { return JSON.parse(text); } catch { return { error: text }; }
}

// An account with business details, a client and work on it; s: a site session signed in now.
async function account(t, email = EMAIL) {
  const s = await t.session(email);
  const ok = async (m, p, b) => { const r = await t.call(m, p, b, s); assert.equal(r.status, 200, `${m} ${p}: ${JSON.stringify(r.body)}`); return r.body; };
  await ok("PATCH", "/v1/settings", { name: "Sample Consulting", address: { street: "3 Example Dr", city: "Ottawa", region: "ON", postal: "K1A 0A1", country: "CA" } });
  await ok("PUT", "/v1/clients/Alderbrook", { rate: 100 });
  return { s, ok };
}

describe("the web: write-only, masked, a recent sign-in to change", () => {
  test("added, listed, changed and removed: only masked values and the plain fields come back", async () => {
    const t = make();
    const { ok } = await account(t);
    const eft = await ok("POST", "/v1/payment", EFT);
    assert.deepEqual({ ...eft, id: "x", added: "x", changed: "x" }, { id: "x", type: "eft", country: "CA", institution: "•••", transit: "•••", account: "•••053", holder: "•••ple", added: "x", changed: "x" });
    const link = await ok("POST", "/v1/payment", { ...LINK, label: "Stripe" });
    assert.equal(link.url, LINK.url, "a link isn't sensitive: it is shown");
    const list = await ok("GET", "/v1/payment");
    assert.deepEqual(list.methods.map((m) => m.id), [eft.id, link.id]);
    assert.equal(list.country, "CA", "the default bank country: your address's");
    // An edit sends what changed; the masked fields sent back as shown keep their values.
    const changed = await ok("PATCH", `/v1/payment/${eft.id}`, { ...eft, holder: "Jordan Other" });
    assert.equal(changed.holder, "•••her");
    assert.equal(changed.account, "•••053");
    assert.deepEqual(leaks([eft, link, list, changed]), []);
    assert.deepEqual(await ok("DELETE", `/v1/payment/${link.id}`), { deleted: link.id });
    assert.deepEqual((await ok("GET", "/v1/payment")).methods.map((m) => m.id), [eft.id]);
    assert.equal((await t.call("PATCH", "/v1/payment/pm_nope", { label: "x" }, (await account(t, "other@example.com")).s)).status, 404, "another account's, or none: not found");
    assert.equal((await t.call("POST", "/v1/payment", { ...EFT, account: "12" }, (await t.session(EMAIL)))).status, 400);
  });

  test("a sign-in more than 5 minutes old is asked to sign in again (reauth), then the change goes through", async () => {
    const t = make();
    const { s } = await account(t);
    t.advance(6 * 60e3);
    for (const [m, p, b] of [["POST", "/v1/payment", EFT], ["PATCH", "/v1/payment/pm_x", { label: "x" }], ["DELETE", "/v1/payment/pm_x"]]) {
      const r = await t.call(m, p, b, s);
      assert.equal(r.status, 401, `${m} ${p}`);
      assert.equal(r.body.reauth, true);
      assert.equal(r.body.signIn, undefined, "not signed out: asked to sign in again for this");
    }
    assert.equal((await t.call("GET", "/v1/payment", null, s)).status, 200, "reading (masked) needs no fresh sign-in");
    assert.equal(t.mails.filter((m) => /payment details/.test(m[1])).length, 0, "nothing changed, nothing said");
    const again = (await t.call("POST", "/api/login/google", { credential: t.googleToken(EMAIL) })).body.session;
    assert.equal((await t.call("POST", "/v1/payment", EFT, again)).status, 200);
  });

  test("a plan token, a computer's session and an API key can read but not change payment details", async () => {
    const t = make();
    const { s, ok } = await account(t);
    pro(t);
    const plan = (await t.call("GET", "/api/plan", null, s)).body.token;
    const key = (await ok("POST", "/api/apikeys", { name: "script" })).key;
    const dev = await connect(t, { email: EMAIL, scope: "device", redirect: "http://127.0.0.1:5555/callback" });
    const device = (await t.call("POST", "/api/login/oauth", null, dev.access_token)).body.session;
    for (const [who, token] of [["plan", plan], ["API key", key], ["computer", device]]) {
      assert.equal((await t.call("GET", "/v1/payment", null, token)).status, 200, who);
      const r = await t.call("POST", "/v1/payment", EFT, token);
      assert.equal(r.status, 403, who);
      assert.match(r.body.error, /in the app .* or through your agent/);
    }
  });

  test("each client chooses which methods print on its invoice: none by default; refers to them by id", async () => {
    const t = make();
    const { ok } = await account(t);
    const eft = await ok("POST", "/v1/payment", EFT), link = await ok("POST", "/v1/payment", LINK);
    assert.deepEqual((await ok("GET", "/v1/clients/Alderbrook")).paymentMethods, []);
    const c = await ok("PUT", "/v1/clients/Alderbrook", { paymentMethods: [link.id, eft.id], rate: 120 });
    assert.deepEqual(c.paymentMethods, [link.id, eft.id]);
    assert.equal(c.rate, 120);
    assert.deepEqual((await ok("GET", "/v1/clients")).clients.find((x) => x.name === "Alderbrook").paymentMethods, [link.id, eft.id]);
    const bad = await t.call("PUT", "/v1/clients/Alderbrook", { paymentMethods: ["pm_nope"] }, (await t.session(EMAIL)));
    assert.equal(bad.status, 404);
    await ok("DELETE", `/v1/payment/${link.id}`);
    assert.deepEqual((await ok("GET", "/v1/clients/Alderbrook")).paymentMethods, [eft.id], "a removed method leaves every client's choice");
    await ok("DELETE", "/v1/clients/Alderbrook");
    await ok("PUT", "/v1/clients/Alderbrook", {});
    assert.deepEqual((await ok("GET", "/v1/clients/Alderbrook")).paymentMethods, [], "a deleted client's choice went with it");
  });

  test("this computer's API (no account) has none: it says they're kept on the account", async () => {
    const backend = { read: async () => ({ settings: {}, clients: { A: {} } }), write: async () => {} };
    const call = bookApi(backend);
    for (const [m, p, b] of [["GET", "/v1/payment"], ["POST", "/v1/payment", EFT], ["PUT", "/v1/clients/A", { paymentMethods: [] }]]) {
      const r = await call(m, p, {}, b);
      assert.equal(r.status, 404, `${m} ${p}`);
      assert.match(r.body.error, /only on the account/);
    }
    assert.equal((await call("GET", "/v1/clients/A")).body.paymentMethods, undefined);
  });
});

describe("every change is emailed to the owner", () => {
  test("added, changed, removed: what, by kind and masked value, when, and what to do if it wasn't you; never a value", async () => {
    const t = make();
    const { ok } = await account(t);
    const eft = await ok("POST", "/v1/payment", EFT);
    await ok("PATCH", `/v1/payment/${eft.id}`, { account: "7654321099" });
    await ok("DELETE", `/v1/payment/${eft.id}`);
    const sent = t.mails.filter((m) => m[1] === "Your payment details changed");
    assert.equal(sent.length, 3);
    assert.ok(sent.every((m) => m[0] === EMAIL), "to the account's owner only");
    const [added, changed, removed] = sent.map((m) => m[2]);
    assert.match(added, /^Added: Direct deposit \(EFT\) •••053$/m);
    assert.match(changed, /^Changed: Direct deposit \(EFT\) •••099 \(was Direct deposit \(EFT\) •••053\)$/m);
    assert.match(removed, /^Removed: Direct deposit \(EFT\) •••099$/m);
    assert.match(added, /\d{4}-\d\d-\d\d \d\d:\d\d UTC/);
    assert.match(added, /from the app/);
    assert.match(added, /If this wasn't you, sign in at https:\/\/workstub\.dev\/account/);
    assert.deepEqual(leaks(sent), []);
    assert.ok(!JSON.stringify(sent).includes("7654321099"));
  });
});

describe("the agent (MCP): the same tools, masked, its own sign-in, and the email", () => {
  test("lists, adds, changes and removes methods, and chooses them for a client; each change is emailed", async () => {
    const t = make();
    await account(t);
    const { access_token } = await connect(t, { email: EMAIL });
    t.advance(30 * 60e3); // the web's 5 minutes don't apply: the agent has its own sign-in
    const added = await tool(t, access_token, "add_payment_method", EFT);
    assert.equal(added.account, "•••053", JSON.stringify(added));
    const changed = await tool(t, access_token, "update_payment_method", { id: added.id, holder: "Jordan Other" });
    assert.equal(changed.holder, "•••her");
    const listed = await tool(t, access_token, "list_payment_methods");
    assert.deepEqual(listed.methods.map((m) => m.id), [added.id]);
    const c = await tool(t, access_token, "update_client", { name: "Alderbrook", paymentMethods: [added.id] });
    assert.deepEqual(c.paymentMethods, [added.id]);
    assert.deepEqual((await tool(t, access_token, "remove_payment_method", { id: added.id, confirm: true })), { deleted: added.id });
    const mails = t.mails.filter((m) => m[1] === "Your payment details changed");
    assert.equal(mails.length, 3);
    assert.match(mails[0][2], /through your agent/);
    assert.deepEqual(leaks([added, changed, listed, c, mails]), []);
    assert.match((await tool(t, access_token, "add_payment_method", { ...EFT, account: "1" })).error, /account must be 7 to 12 digits/);
  });

  test("removing asks first: without confirm nothing is removed", async () => {
    const t = make();
    await account(t);
    const { access_token } = await connect(t, { email: EMAIL });
    const added = await tool(t, access_token, "add_payment_method", LINK);
    const asked = await tool(t, access_token, "remove_payment_method", { id: added.id });
    assert.match(asked.confirm, /Nothing was removed/);
    assert.equal((await tool(t, access_token, "list_payment_methods")).methods.length, 1);
  });
});

describe("computers never receive payment details", () => {
  const device = { id: "dev-00000001", public: "A".repeat(43) };
  test("not in what a computer syncs down; refused in what it sends; a computer's sync keeps them", async () => {
    const t = make();
    const { ok } = await account(t);
    const eft = await ok("POST", "/v1/payment", EFT);
    await ok("PUT", "/v1/clients/Alderbrook", { paymentMethods: [eft.id] });
    const dev = await connect(t, { email: EMAIL, scope: "device", redirect: "http://127.0.0.1:5555/callback" });
    const ds = (await t.call("POST", "/api/login/oauth", null, dev.access_token)).body.session;
    const down = (await t.call("GET", "/api/sync/config", null, ds)).body;
    const text = JSON.stringify(down);
    for (const s of [eft.id, "•••", "payment", "sealed", ...SECRETS]) assert.ok(!text.includes(s), `sync carries ${s}`);
    const config = { ...down.config, updated: new Date(Date.now() + 1000).toISOString() };
    for (const sneaky of [{ ...config, payment: { methods: [] } }, { ...config, clients: { Alderbrook: { rate: 100, paymentMethods: [eft.id] } } }, { ...config, profile: { ...config.profile, paymentMethods: [] } }]) {
      const r = await t.call("POST", "/api/sync/config", { config: sneaky, device, keyfp: "0123456789abcdef" }, ds);
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.match(r.body.error, /payment details are never synced/);
    }
    assert.equal((await t.call("POST", "/api/sync/config", { config, device, keyfp: "0123456789abcdef" }, ds)).status, 200);
    assert.deepEqual((await ok("GET", "/v1/clients/Alderbrook")).paymentMethods, [eft.id], "the choice stays");
    assert.equal((await ok("GET", "/v1/payment")).methods.length, 1, "the methods stay");
  });

  test("cleanConfig refuses them; mergeHeld never takes them from a computer's copy", () => {
    assert.throws(() => cleanConfig({ clients: { A: { paymentMethods: ["pm_1"] } } }), (e) => e instanceof Invalid && /never synced/.test(e.message));
    assert.throws(() => cleanConfig({ payment: {} }), Invalid);
    assert.deepEqual(mergeHeld({}, { A: { rate: 1, paymentMethods: ["pm_1"], payment: {} } }, []), { A: { rate: 1 } });
  });
});

describe("only the PDF has the full values", () => {
  test("the invoice prints a PAYMENT block with the chosen methods in full and a link; the answer, its JSON and the email don't", async () => {
    const t = make();
    const { ok } = await account(t);
    pro(t);
    const eft = await ok("POST", "/v1/payment", EFT), et = await ok("POST", "/v1/payment", ETRANSFER), link = await ok("POST", "/v1/payment", LINK);
    await ok("PUT", "/v1/clients/Alderbrook", { paymentMethods: [eft.id, et.id, link.id] });
    const today = new Date().toLocaleDateString("en-CA");
    await ok("POST", "/v1/entries", { client: "Alderbrook", date: today, hours: 2, description: "Checkout fixes" });
    const range = { client: "Alderbrook", from: today, to: today };
    const lines = await ok("POST", "/v1/documents", { ...range, preview: true });
    assert.deepEqual(leaks(lines), []);
    const made = await ok("POST", "/v1/documents", { ...range, make: ["invoice"], send: "me" });
    const pdf = made.files.find((f) => f.name.endsWith(".pdf"));
    const text = pdfText(pdf.data);
    assert.match(text, /PAYMENT Direct deposit \(EFT\) Institution 999 · Transit 12345 · Account 1234567053 Account holder: Jordan Sample Interac e-Transfer: pay\.sample@example\.com Pay online: https:\/\/buy\.stripe\.com\/test_7sample/);
    assert.match(Buffer.from(pdf.data, "base64").toString("latin1"), /\/URI \(https:\/\/buy\.stripe\.com\/test_7sample\)/, "the link is clickable");
    const json = made.files.find((f) => f.name.endsWith(".json"));
    assert.deepEqual(leaks(Buffer.from(json.data, "base64").toString()), [], "the invoice's record (.json) doesn't carry them");
    assert.deepEqual(leaks({ ...made, files: made.files.map((f) => f.name) }), []);
    const mail = t.mails.find((m) => m[3]?.length);
    assert.deepEqual(leaks([mail[1], mail[2], mail[4]]), [], "the email's subject, text and HTML");
    assert.match(pdfText(mail[3].find((a) => a.name.endsWith(".pdf")).data), /Account 1234567053/, "the attached PDF carries them");
    // A preview's file too (Professional: the invoice as it will be).
    const preview = await ok("POST", "/v1/documents", { ...range, make: ["invoice"], preview: "files" });
    assert.match(pdfText(preview.files[0].data), /Account 1234567053/);
  });

  test("a client without methods: no PAYMENT block; notes stay as they were", async () => {
    const t = make();
    const { ok } = await account(t);
    pro(t);
    await ok("POST", "/v1/payment", EFT);
    const today = new Date().toLocaleDateString("en-CA");
    await ok("POST", "/v1/entries", { client: "Alderbrook", date: today, hours: 2, description: "Work" });
    const text = pdfText((await ok("POST", "/v1/documents", { client: "Alderbrook", from: today, to: today, make: ["invoice"] })).files[0].data);
    assert.ok(!/PAYMENT|1234567053/.test(text), text);
    await ok("PUT", "/v1/clients/Alderbrook", { notes: "PO 4471" });
    const noted = pdfText((await ok("POST", "/v1/documents", { client: "Alderbrook", from: today, to: today, make: ["invoice"] })).files[0].data);
    assert.match(noted, /PAYMENT PO 4471/);
  });
});

describe("not in logs", () => {
  test("a whole round of changes, documents and a failure on our side logs no value", async () => {
    const logged = [];
    const keep = { log: console.log, error: console.error, warn: console.warn, info: console.info };
    for (const k of Object.keys(keep)) console[k] = (...a) => logged.push(a.map(String).join(" "));
    try {
      let fail = false;
      const t = make({ mail: async (to, subject, text) => { if (fail && /payment/.test(subject)) throw new Error(`SES refused: ${text}`); } });
      const { ok } = await account(t);
      pro(t);
      const eft = await ok("POST", "/v1/payment", EFT);
      await ok("PUT", "/v1/clients/Alderbrook", { paymentMethods: [eft.id] });
      const today = new Date().toLocaleDateString("en-CA");
      await ok("POST", "/v1/entries", { client: "Alderbrook", date: today, hours: 1, description: "Work" });
      await ok("POST", "/v1/documents", { client: "Alderbrook", from: today, to: today, send: "me" });
      fail = true;
      const r = await t.call("PATCH", `/v1/payment/${eft.id}`, { holder: "Jordan Sample", account: "7654321099" }, await t.session(EMAIL));
      assert.equal(r.status, 500, "the mail service failing is our error");
      await t.h.schedule(() => {});
    } finally { Object.assign(console, keep); }
    assert.ok(logged.length > 0, "something was logged (the failure)");
    assert.deepEqual(leaks(logged), []);
    assert.ok(!logged.join("\n").includes("7654321099"));
  });
});

describe("deleted with the account; exported masked", () => {
  test("the export lists them masked; deleting the account leaves nothing of them", async () => {
    const t = make();
    const { s, ok } = await account(t);
    const eft = await ok("POST", "/v1/payment", EFT);
    await ok("PUT", "/v1/clients/Alderbrook", { paymentMethods: [eft.id] });
    const exported = await ok("GET", "/api/account/export");
    assert.deepEqual(exported.payment.methods.map((m) => m.account), ["•••053"]);
    assert.deepEqual(exported.payment.clients, { Alderbrook: [eft.id] });
    assert.deepEqual(leaks(exported), []);
    assert.ok(!JSON.stringify(exported).includes("sealed"), "no ciphertext either");
    assert.ok(JSON.stringify(await t.store.get(`acct#${sha(EMAIL)}`)).includes("sealed"), "kept (sealed) before");
    assert.equal((await t.call("POST", "/api/account/delete", { confirm: EMAIL }, s)).status, 200);
    assert.equal(await t.store.get(`acct#${sha(EMAIL)}`), null);
    const left = JSON.stringify([...t.store.m.values()].map((r) => r.value));
    assert.ok(!left.includes(eft.id) && !left.includes("sealed"), "nothing of them is left anywhere in the store");
  });
});
