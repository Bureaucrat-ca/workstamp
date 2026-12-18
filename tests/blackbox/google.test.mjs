// Sign in with Google, beside the emailed code: on the account page and on the MCP sign-in page.
// Google is faked (server/fakes.mjs): its published keys, ID tokens signed with them, and its
// browser script, whose button signs in at once.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { GOOGLE_CLIENT_ID } from "../../server/fakes.mjs";
import { closeBrowser, page, startServer } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const googleToken = async (q) => (await (await server.fake("/fake/google-token?" + new URLSearchParams(q))).json()).credential;
const google = async (q) => server.api("POST", "/api/login/google", { credential: await googleToken(q) });

test("a Google ID token signs in like an emailed code: the same session, the email lowercased", async () => {
  assert.deepEqual((await server.api("GET", "/api/config")).body, { googleClientId: GOOGLE_CLIENT_ID });
  const res = await google({ email: "Gail@Example.com" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(Object.keys(res.body), ["session"]);
  const plan = await server.api("GET", "/api/plan", null, res.body.session);
  assert.equal(plan.status, 200);
  assert.equal(plan.body.email, "gail@example.com");
  // Google writes either issuer.
  assert.equal((await google({ email: "gail@example.com", iss: "accounts.google.com" })).status, 200);
});

test("Google tokens that aren't for us, aren't Google's, have expired or carry an unverified email are refused", async () => {
  const cases = {
    "wrong aud": { aud: "someone-else.apps.googleusercontent.com" },
    "wrong iss": { iss: "https://evil.example" },
    expired: { expired: 1 },
    "email_verified false": { unverified: 1 },
    "bad signature": { key: "other" },
    "wrong kid": { kid: "not-a-google-key" },
  };
  for (const [name, q] of Object.entries(cases)) {
    const res = await google({ email: "eve@example.com", ...q });
    assert.equal(res.status, 400, name);
    assert.ok(!res.body.session, name);
  }
  for (const credential of [undefined, "", "a.b.c", "nope"]) {
    assert.equal((await server.api("POST", "/api/login/google", { credential })).status, 400, String(credential));
  }
});

test("the account page signs in with Google's button and goes on to start Professional", async () => {
  const p = await page({ width: 390 });
  await p.goto(server.url + "/account");
  await p.evaluate(() => (window.fakeGoogleEmail = "Ada@Example.com"));
  const button = p.getByRole("button", { name: "Sign in with Google" });
  await button.waitFor();
  const top = async (l) => (await l.boundingBox()).y;
  assert.ok(await top(button) < await top(p.locator("#email")), "Google's button is above the email form");
  await p.getByText("or", { exact: true }).waitFor();
  await button.click();
  await p.waitForURL(/\/app$/);
  await p.waitForFunction(() => [...document.querySelectorAll("[data-email]")].some((e) => e.textContent === "ada@example.com"));
  await p.click("[data-view=home] [data-plan=pro]");
  await p.waitForURL(/\/app#settings\/account$/);
  await p.waitForSelector("#plan-title:has-text('Professional')");
  assert.deepEqual(p.errors, []);
  await p.close();
});

// The MCP sign-in page (server/oauth.mjs).
const REDIRECT = "http://127.0.0.1:7777/callback";
const form = (o) => new URLSearchParams(o).toString();
const post = (path, body, headers = {}) => fetch(server.url + path, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers }, body: form(body) });

async function professional(email) {
  const { session } = (await google({ email })).body;
  const { url } = (await server.api("POST", "/api/checkout", { plan: "pro" }, session)).body;
  assert.equal((await fetch(url, { redirect: "manual" })).status, 303);
}

async function authorizeUrl() {
  const client = await (await fetch(server.url + "/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Test Agent" }) })).json();
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = `${server.url}/oauth/authorize?${form({ response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s1" })}`;
  return { url, verifier, clientId: client.client_id };
}

test("the MCP sign-in page takes a Google token in place of the emailed code, bound to its browser", async () => {
  await professional("mo@example.com");
  const { url, verifier, clientId } = await authorizeUrl();
  const page_ = await fetch(url, { redirect: "manual" });
  const html = await page_.text();
  // Google's button refuses to load without the page's origin (no-referrer breaks it); only the origin goes.
  assert.equal(page_.headers.get("referrer-policy"), "strict-origin");
  assert.match(html, /https:\/\/accounts\.google\.com\/gsi\/client/);
  assert.match(html, new RegExp(GOOGLE_CLIENT_ID.replaceAll(".", "\\.")));
  const nonce = /name="nonce" value="([^"]+)"/.exec(html)[1];
  const cookie = page_.headers.get("set-cookie").split(";")[0];

  // Without the page's cookie (another site posting a token), nothing happens.
  const forged = await post("/oauth/authorize", { nonce, credential: await googleToken({ email: "mo@example.com" }) });
  assert.match(await forged.text(), /expired/);
  // A bad token shows the page again, with the error; the page still works after.
  const bad = await post("/oauth/authorize", { nonce, credential: await googleToken({ email: "mo@example.com", aud: "other" }) }, { Cookie: cookie });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /role="alert"/);

  const ok = await post("/oauth/authorize", { nonce, credential: await googleToken({ email: "Mo@Example.com" }) }, { Cookie: cookie });
  assert.equal(ok.status, 302, await ok.text());
  const back = new URL(ok.headers.get("location"));
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get("state"), "s1");
  const tokens = await post("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code: back.searchParams.get("code"), redirect_uri: REDIRECT, code_verifier: verifier });
  assert.equal(tokens.status, 200);
  assert.ok((await tokens.json()).access_token);
  // The nonce is spent.
  assert.match(await (await post("/oauth/authorize", { nonce, credential: await googleToken({ email: "mo@example.com" }) }, { Cookie: cookie })).text(), /expired/);
});

test("the MCP sign-in page's Google button completes the sign-in in a browser", async () => {
  await professional("lu@example.com");
  const { url } = await authorizeUrl();
  const p = await page({ width: 390 });
  await p.goto(url);
  await p.evaluate(() => (window.fakeGoogleEmail = "lu@example.com"));
  const back = p.waitForRequest((r) => r.url().startsWith(REDIRECT));
  await p.getByRole("button", { name: "Sign in with Google" }).click();
  const landed = new URL((await back).url()); // nothing listens there: the request is enough
  assert.ok(landed.searchParams.get("code"));
  assert.equal(landed.searchParams.get("state"), "s1");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("Google sign-ins are rate-limited per address, like emailed codes", async () => {
  let status;
  for (let i = 0; i < 25 && status !== 429; i++) status = (await google({ email: `r${i}@example.com` })).status;
  assert.equal(status, 429);
});

test("the account page holds the Google button's place from the start: the email form doesn't move when it appears", async () => {
  const p = await page({ width: 390, height: 844 });
  // Google's script comes late (a slow connection); the page is drawn before it.
  await p.route("https://accounts.google.com/**", async (r) => { await new Promise((ok) => setTimeout(ok, 800)); await r.fallback(); });
  await p.goto(server.url + "/account", { waitUntil: "domcontentloaded" });
  await p.waitForSelector("#email", { state: "visible" });
  const top = () => p.$eval("#email", (e) => Math.round(e.getBoundingClientRect().top));
  const before = await top();
  await p.waitForSelector("#google > *");
  assert.equal(await top(), before, "the email field stays where it was drawn");
  await p.close();
});
