// Sets up the Stripe account the key points at (sandbox or live): two products, their prices for
// both price-test variants, monthly and yearly, and the customer portal. Safe to run again: it
// finds what's there by metadata and lookup key, and only fills gaps.
//   node --env-file=.env scripts/stripe_setup.mjs
// Prints what it did, never the key.
// --live sets up the live account with STRIPE_LIVE_SETUP_KEY (a one-time key that may write products,
// prices and the portal; delete it after); otherwise the sandbox key.
const LIVE = process.argv.includes("--live");
const KEY = LIVE ? process.env.STRIPE_LIVE_SETUP_KEY || process.env.STRIPE_LIVE_SECRET_KEY : process.env.STRIPE_SECRET_KEY;
if (!KEY) throw new Error((LIVE ? "STRIPE_LIVE_SECRET_KEY" : "STRIPE_SECRET_KEY") + " is not set");
if (LIVE !== /_live_/.test(KEY)) throw new Error(LIVE ? "that isn't a live key" : "STRIPE_SECRET_KEY must be a test key; use --live for live");
const SITE = "https://workstamp.dev";

// SaaS for business use: the tax code Managed Payments needs to collect and remit sales tax and VAT.
const TAX_CODE = "txcd_10103001";

// Price test (site/index.html): variant a = 19/49, variant b = 29/59 (USD, per month; Team per
// seat). Yearly = 10 months. Lookup keys are what the API asks for, so prices can change without
// code changes.
export const PLANS = {
  solo: { name: "Workstamp Solo", description: "Stamped invoices from your coding sessions, with links clients can check. For independent developers.", a: 19, b: 29 },
  team: { name: "Workstamp Team", description: "Everything in Solo, a seat for each developer on one bill.", a: 49, b: 59 },
};
export const lookupKey = (plan, variant, interval) => `${plan}_${variant}_${interval}`;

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
  const fields = { name: p.name, description: p.description, tax_code: TAX_CODE, url: SITE, "metadata[app]": "workstamp", "metadata[plan]": plan };
  // List, not search: search lags by up to a minute, so a quick rerun would make duplicates.
  let product = (await stripe("/products?active=true&limit=100")).data.find((x) => x.metadata?.app === "workstamp" && x.metadata?.plan === plan);
  product = product ? await stripe("/products/" + product.id, fields) : await stripe("/products", fields);
  console.log(`${plan}: product ${product.id}`);

  for (const variant of ["a", "b"]) {
    for (const interval of ["month", "year"]) {
      const key = lookupKey(plan, variant, interval);
      const amount = p[variant] * (interval === "year" ? 10 : 1) * 100;
      const found = (await stripe("/prices?active=true&lookup_keys[]=" + key)).data[0];
      if (found && found.unit_amount === amount && found.product === product.id) {
        console.log(`  ${key}: exists ${found.id} (US$${amount / 100}/${interval})`);
        continue;
      }
      // A price's amount can't change: make a new one and move the lookup key to it.
      const price = await stripe("/prices", {
        product: product.id, currency: "usd", unit_amount: String(amount), "recurring[interval]": interval,
        tax_behavior: "inclusive", lookup_key: key, transfer_lookup_key: "true",
        nickname: `${p.name}, ${interval === "year" ? "yearly" : "monthly"} (${variant})`,
        "metadata[variant]": variant,
      });
      if (found) await stripe("/prices/" + found.id, { active: "false" });
      console.log(`  ${key}: created ${price.id} (US$${amount / 100}/${interval}, tax included)`);
    }
  }
}

// The customer portal: cancel at period end, update the card, see invoices. No plan switching:
// the price test gives each product two prices per interval, which the portal can't offer, so
// changing plan or seats goes through our own account page. The email can't be changed there.
const portal = {
  "business_profile[headline]": "Workstamp: manage your plan",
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
