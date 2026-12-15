// Sets up the Stripe account the key points at (sandbox or live): the Professional plan, its
// price, and the customer portal; older plans are archived. Safe to run again: it
// finds what's there by metadata and lookup key, and only fills gaps.
//   node --env-file=.env scripts/stripe_setup.mjs
// Prints what it did, never the key.
// Also Stripe's webhook endpoint (workstub.dev/api/stripe/webhook): its signing secret goes into
// .env (STRIPE_WEBHOOK_SECRET; STRIPE_LIVE_WEBHOOK_SECRET with --live), never printed.
// --live sets up the live account with STRIPE_LIVE_SETUP_KEY (a one-time key that may write products,
// prices and the portal; delete it after); otherwise the sandbox key.
import { readFileSync, writeFileSync } from "node:fs";
import { EVENTS } from "../server/stripe-events.mjs";

const LIVE = process.argv.includes("--live");
const KEY = LIVE ? process.env.STRIPE_LIVE_SETUP_KEY || process.env.STRIPE_LIVE_SECRET_KEY : process.env.STRIPE_SECRET_KEY;
if (!KEY) throw new Error((LIVE ? "STRIPE_LIVE_SECRET_KEY" : "STRIPE_SECRET_KEY") + " is not set");
if (LIVE !== /_live_/.test(KEY)) throw new Error(LIVE ? "that isn't a live key" : "STRIPE_SECRET_KEY must be a test key; use --live for live");
const SITE = "https://workstub.dev";

// SaaS for business use: the tax code Managed Payments needs to collect and remit sales tax and VAT.
const TAX_CODE = "txcd_10103001";

// One plan: Workstub Professional, US$19 a month, tax included, with 30 days free (set at
// checkout). The lookup key is what the API asks for, so the price can change without code changes.
export const PLANS = {
  pro: { name: "Workstub Professional", description: "Your timesheets and invoices, made from your coding sessions and emailed on your schedule.", prices: { month: 19 } },
};
// Plans sold before Professional: archived, so they can't be bought. Existing subscriptions go on.
const RETIRED = ["solo", "team"];

async function stripe(path, form, method = form ? "POST" : "GET") {
  const res = await fetch("https://api.stripe.com/v1" + path, {
    method,
    headers: { Authorization: "Bearer " + KEY, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Stripe ${path}: ${body.error?.message ?? res.status}`);
  return body;
}

const mode = /^(sk|rk)_live/.test(KEY) ? "live" : "sandbox";
console.log(`Stripe (${mode})`);

for (const [plan, p] of Object.entries(PLANS)) {
  const fields = { name: p.name, description: p.description, tax_code: TAX_CODE, url: SITE, "metadata[app]": "workstub", "metadata[plan]": plan };
  // List, not search: search lags by up to a minute, so a quick rerun would make duplicates.
  let product = (await stripe("/products?active=true&limit=100")).data.find((x) => x.metadata?.app === "workstub" && x.metadata?.plan === plan);
  product = product ? await stripe("/products/" + product.id, fields) : await stripe("/products", fields);
  console.log(`${plan}: product ${product.id}`);
  for (const [interval, usd] of Object.entries(p.prices)) {
    const key = `${plan}_${interval}`, amount = usd * 100;
    const found = (await stripe("/prices?active=true&lookup_keys[]=" + key)).data[0];
    if (found && found.unit_amount === amount && found.product === product.id) { console.log(`  ${key}: exists ${found.id} (US$${usd}/${interval})`); continue; }
    // A price's amount can't change: make a new one and move the lookup key to it.
    const price = await stripe("/prices", {
      product: product.id, currency: "usd", unit_amount: String(amount), "recurring[interval]": interval,
      tax_behavior: "inclusive", lookup_key: key, transfer_lookup_key: "true", nickname: `${p.name}, ${interval}ly`,
    });
    if (found) await stripe("/prices/" + found.id, { active: "false" });
    console.log(`  ${key}: created ${price.id} (US$${usd}/${interval}, tax included)`);
  }
}

for (const product of (await stripe("/products?active=true&limit=100")).data.filter((x) => x.metadata?.app === "workstub" && RETIRED.includes(x.metadata?.plan))) {
  for (const price of (await stripe(`/prices?active=true&product=${product.id}&limit=100`)).data) await stripe("/prices/" + price.id, { active: "false" });
  await stripe("/products/" + product.id, { active: "false" });
  console.log(`${product.metadata.plan}: archived ${product.id}`);
}

// The customer portal: cancel at period end, update the card, see invoices. There is one plan, so
// nothing to switch to. The email can't be changed there (it's the account).
const portal = {
  "business_profile[headline]": "Workstub: manage your plan",
  "business_profile[privacy_policy_url]": SITE + "/privacy",
  "business_profile[terms_of_service_url]": SITE + "/terms",
  default_return_url: SITE + "/account",
  "features[subscription_cancel][enabled]": "true",
  "features[subscription_cancel][mode]": "at_period_end",
  "features[subscription_cancel][cancellation_reason][enabled]": "true",
  "features[subscription_cancel][cancellation_reason][options][0]": "too_expensive",
  "features[subscription_cancel][cancellation_reason][options][1]": "unused",
  "features[subscription_cancel][cancellation_reason][options][2]": "missing_features",
  "features[subscription_cancel][cancellation_reason][options][3]": "other",
  "features[subscription_update][enabled]": "false",
  "features[payment_method_update][enabled]": "true",
  "features[invoice_history][enabled]": "true",
  "features[customer_update][enabled]": "false",
};
const current = (await stripe("/billing_portal/configurations?is_default=true&limit=1")).data[0];
const config = current ? await stripe("/billing_portal/configurations/" + current.id, portal) : await stripe("/billing_portal/configurations", portal);
console.log(current ? "portal updated" : "portal created", config.id);

// The webhook (server/stripe-events.mjs): Stripe tells the API when Professional starts, renews,
// fails to renew or is cancelled, and the API emails the owner. Stripe shows the endpoint's
// signing secret only when it makes it: written to .env here, never printed. Then sync .env
// (scripts/sync_env_secrets.py) and run scripts/aws_setup.py, which gives it to the Lambda.
const HOOK = SITE + "/api/stripe/webhook";
const SECRET_NAME = LIVE ? "STRIPE_LIVE_WEBHOOK_SECRET" : "STRIPE_WEBHOOK_SECRET";
const hookFields = { url: HOOK, description: "Workstub: tells the owner about subscriptions", ...Object.fromEntries(EVENTS.map((e, i) => [`enabled_events[${i}]`, e])) };
const hook = (await stripe("/webhook_endpoints?limit=100")).data.find((w) => w.url === HOOK);
if (hook) {
  await stripe("/webhook_endpoints/" + hook.id, hookFields);
  console.log("webhook updated", hook.id, process.env[SECRET_NAME] ? "" : `(${SECRET_NAME} isn't in .env: roll the endpoint's secret in Stripe's dashboard and put it there)`);
} else {
  const made = await stripe("/webhook_endpoints", hookFields);
  const envFile = new URL("../.env", import.meta.url);
  let text = "";
  try { text = readFileSync(envFile, "utf8"); } catch {}
  const line = `${SECRET_NAME}=${made.secret}`;
  text = new RegExp(`^${SECRET_NAME}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${SECRET_NAME}=.*$`, "m"), () => line) : text + (text && !text.endsWith("\n") ? "\n" : "") + line + "\n";
  writeFileSync(envFile, text);
  console.log("webhook created", made.id, `(${SECRET_NAME} written to .env: sync it, then run scripts/aws_setup.py)`);
}
