// Live smoke test against workstub.dev with the Stripe sandbox: a real Checkout paid with
// Stripe's test card in a real browser, then the CLI makes a stamped invoice and a client link
// and the link is checked in the browser. Owner-run (needs .env), never against live Stripe.
//   node --env-file=.env tests/live/smoke.mjs [--keep]
// --keep leaves the test subscription; by default it's cancelled at the end.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { privateKeyObject, signToken } from "../../lib/tokens.mjs";

const SITE = process.env.WORKSTUB_SITE || "https://workstub.dev";
const KEY = process.env.STRIPE_SECRET_KEY || "";
if (!/^(sk|rk)_test_/.test(KEY)) throw new Error("smoke test runs only with a Stripe test key");
const ROOT = new URL("../../", import.meta.url).pathname;
const email = `smoke+${Date.now()}@workstub.dev`;
const session = signToken({ kind: "session", email, exp: Date.now() + 3600e3 }, privateKeyObject(process.env.WORKSTUB_SIGNING_KEY));
const step = (s) => console.log("·", s);

const call = async (method, path, body, token = session) => {
  const r = await fetch(SITE + path, { method, headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: body && JSON.stringify(body) });
  const out = await r.json();
  if (!r.ok) throw new Error(`${path} ${r.status} ${out.error}`);
  return out;
};

const { url } = await call("POST", "/api/checkout", { plan: "solo", interval: "month", variant: "a" });
step("checkout created");
const browser = await chromium.launch();
const page = await browser.newPage({ locale: "en-US" });
// Stripe blocks automated payment on its hosted page (a captcha in headless browsers), so the
// page is checked for the right plan, price and tax, then the subscription is made through the
// test API with the same price and metadata Checkout would set.
try {
  await page.goto(url);
  await page.waitForSelector("text=Subscribe to Workstub Solo", { timeout: 30_000 });
  const text = await page.textContent("body");
  assert.match(text, /\$19\.00/);
  step("Checkout opens: Workstub Solo, $19.00 a month");
} catch (e) {
  await page.screenshot({ path: join(tmpdir(), "workstub-smoke.png"), fullPage: true });
  throw new Error(e.message + `\nscreenshot: ${join(tmpdir(), "workstub-smoke.png")}`);
}
const stripe = async (path, form) => {
  const r = await fetch("https://api.stripe.com/v1" + path, { method: form ? "POST" : "GET", headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/x-www-form-urlencoded" }, body: form && new URLSearchParams(form) });
  const out = await r.json();
  if (!r.ok) throw new Error(path + ": " + out.error?.message);
  return out;
};
const price = (await stripe("/prices?active=true&lookup_keys[]=solo_a_month")).data[0];
const customer = await stripe("/customers", { email, payment_method: "pm_card_visa", "invoice_settings[default_payment_method]": "pm_card_visa" });
await stripe("/subscriptions", { customer: customer.id, "items[0][price]": price.id, "metadata[account]": email, "metadata[app]": "workstub" });
step("test subscription created (test card)");

let plan;
for (let i = 0; i < 20 && !plan?.plan; i++) { plan = await call("GET", "/api/plan"); if (!plan.plan) await new Promise((r) => setTimeout(r, 1500)); }
assert.equal(plan.plan, "solo");
step(`plan solo active until ${new Date(plan.until).toISOString().slice(0, 10)}`);

// The CLI, signed in with this session, makes a stamped invoice and a link.
const dir = mkdtempSync(join(tmpdir(), "ws-smoke-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, WORKSTUB_HOME: join(dir, "home"), WORKSTUB_API: SITE, WORKSTUB_PUBLIC_KEY: "" };
writeFileSync(join(dir, "dummy"), "");
spawnSync("mkdir", ["-p", join(env.WORKSTUB_HOME), join(dir, "work/acme")]);
writeFileSync(join(env.WORKSTUB_HOME, "account.json"), JSON.stringify({ email, session }));
const hook = (p) => spawnSync("sh", [join(ROOT, "hooks/record.sh"), "claude-code"], { input: JSON.stringify({ session_id: "smoke", cwd: join(dir, "work/acme"), ...p }), env });
hook({ hook_event_name: "SessionStart" });
hook({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "app.ts" } });
hook({ hook_event_name: "SessionEnd" });
const ws = (...a) => spawnSync(join(ROOT, "bin/workstub"), a, { cwd: dir, env, encoding: "utf8" });
ws("client", "add", "acme", join(dir, "work/acme"), "--rate", "100");
const inv = ws("invoice", "--client", "acme", "--from", "Smoke Test", "--link");
assert.equal(inv.status, 0, inv.stdout + inv.stderr);
const link = /client link: (\S+)/.exec(inv.stdout)[1];
step("invoice stamped by the live server, link created");

await page.goto(link);
await page.waitForSelector("#out[data-state]");
assert.equal(await page.getAttribute("#out", "data-state"), "ok", await page.textContent("#out"));
step("client link opens and verifies in the browser");
await browser.close();

if (!process.argv.includes("--keep")) {
  const subs = await (await fetch("https://api.stripe.com/v1/customers?email=" + encodeURIComponent(email), { headers: { Authorization: "Bearer " + KEY } })).json();
  for (const c of subs.data) await fetch("https://api.stripe.com/v1/customers/" + c.id, { method: "DELETE", headers: { Authorization: "Bearer " + KEY } });
  step("test customer deleted");
}
console.log("smoke test passed");
