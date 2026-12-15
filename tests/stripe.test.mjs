// The Stripe adapter against Stripe's documented response shapes (fetch stubbed): what the API
// asks Stripe, and how it reads the answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { realStripe } from "../server/outside.mjs";

function stub(routes) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method, body: init.body });
    const path = String(url).replace("https://api.stripe.com/v1", "");
    if (path.split("&").filter((p) => p.startsWith("expand")).some((p) => decodeURIComponent(p).split("=")[1].split(".").length > 4))
      return new Response(JSON.stringify({ error: { message: "You cannot expand more than 4 levels" } }), { status: 400 });
    const hit = Object.entries(routes).find(([k]) => path.startsWith(k));
    return new Response(JSON.stringify(hit ? hit[1] : { error: { message: "no route " + path } }), { status: hit ? 200 : 404 });
  };
  return calls;
}

test("a subscription's plan, seats and period come from its first item", async () => {
  stub({
    "/customers?": { data: [{ id: "cus_1" }] },
    "/subscriptions?": { data: [{ id: "sub_1", status: "active", items: { data: [{ quantity: 3, current_period_end: 1800000000, price: { lookup_key: "team_b_year" } }] } }] },
  });
  assert.deepEqual(await realStripe("sk_test_x").subscriptionsFor("a@b.co"), [{ id: "sub_1", status: "active", plan: "team", seats: 3, periodEnd: 1800000000000 }]);
});

// setup moves a price's lookup key to a new price when the amount or product changes; the
// subscriptions already on the old price keep their plan through the product's metadata.
test("a subscription on a price that lost its lookup key keeps its plan from the product", async () => {
  stub({
    "/customers?": { data: [{ id: "cus_1" }] },
    "/subscriptions?": { data: [{ id: "sub_1", status: "active", items: { data: [{ quantity: 1, current_period_end: 1800000000, price: { lookup_key: null, product: "prod_old" } }] } }] },
    "/products/prod_old": { id: "prod_old", metadata: { app: "workstamp", plan: "pro" } },
  });
  assert.equal((await realStripe("sk_test_x").subscriptionsFor("a@b.co"))[0].plan, "pro");
});

test("checkout uses the looked-up price, the seat count and the account email", async () => {
  const calls = stub({ "/prices?": { data: [{ id: "price_1" }] }, "/customers?": { data: [] }, "/checkout/sessions": { url: "https://checkout.stripe.com/c/pay/x" } });
  const url = await realStripe("sk_test_x").checkout({ email: "a@b.co", lookupKey: "solo_a_month", seats: 1, success: "s", cancel: "c" });
  assert.equal(url, "https://checkout.stripe.com/c/pay/x");
  const form = new URLSearchParams(calls.at(-1).body);
  assert.equal(form.get("line_items[0][price]"), "price_1");
  assert.equal(form.get("customer_email"), "a@b.co");
  assert.equal(form.get("subscription_data[metadata][account]"), "a@b.co");
  assert.equal(form.get("mode"), "subscription");
});

test("a missing price says how to fix it", async () => {
  stub({ "/prices?": { data: [] } });
  await assert.rejects(realStripe("sk_test_x").checkout({ email: "a@b.co", lookupKey: "solo_a_month", seats: 1 }), /stripe_setup/);
});

test("deleting an account cancels its subscription now, not at the period's end", async () => {
  const calls = stub({ "/subscriptions/": { id: "sub_1", status: "canceled" } });
  await realStripe("sk_test_x").cancelSubscription("sub_1");
  assert.deepEqual(calls.map((c) => [c.method, c.url, c.body]), [["DELETE", "https://api.stripe.com/v1/subscriptions/sub_1", undefined]]);
});
