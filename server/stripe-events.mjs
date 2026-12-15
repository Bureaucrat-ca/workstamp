// Stripe's webhook (POST /api/stripe/webhook): Workstub Professional starting, renewing, failing to
// renew and being cancelled, published to the owner (server/pings.mjs). Stripe stays the only
// record of who pays: nothing here changes an account.
//
// Each event is checked against its Stripe-Signature (the endpoint's signing secret,
// STRIPE_WEBHOOK_SECRET, from scripts/stripe_setup.mjs) and refused when older than 5 minutes.
// Refused (400) or failed (500, so Stripe sends it again), the StripeWebhookFailures metric is
// emitted, with Reason "signature" or "processing" (a CloudWatch alarm watches it).
//
// Events used (the endpoint subscribes to these):
//   invoice.paid                    billing_reason subscription_create: started; subscription_cycle: renewed
//   invoice.payment_failed          a payment failed (Stripe tries again)
//   customer.subscription.updated   cancel_at_period_end (or cancel_at) newly set: cancelled, ends then
//   customer.subscription.deleted   the subscription ended
import { createHmac, timingSafeEqual } from "node:crypto";

export const EVENTS = ["invoice.paid", "invoice.payment_failed", "customer.subscription.updated", "customer.subscription.deleted"];
const TOLERANCE = 300e3;

// Stripe-Signature: t=<seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">[,v1=...] (one per secret
// while a secret is rolled). True when one matches and t is within TOLERANCE of now.
export function verify(raw, header, secret, now) {
  if (!secret || typeof header !== "string") return false;
  const parts = header.split(",").map((p) => p.split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!Number.isFinite(t) || Math.abs(now - t * 1000) > TOLERANCE) return false;
  const want = createHmac("sha256", secret).update(`${t}.${raw}`).digest();
  return parts.filter(([k]) => k === "v1").some(([, v]) => {
    const got = Buffer.from(String(v), "hex");
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

// Amounts come in the currency's smallest unit; these have none smaller.
const ZERO_DECIMAL = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]);
const money = (n, cur = "usd") => `${ZERO_DECIMAL.has(cur) ? Number(n) : (Number(n) / 100).toFixed(2)} ${String(cur).toUpperCase()}`;
const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const PLAN = "Workstub Professional";

// Whose it is, and whether it is Workstub's (checkout sets metadata app and account).
function metaOf(o) {
  return o.object === "invoice" ? o.parent?.subscription_details?.metadata || o.subscription_details?.metadata || {} : o.metadata || {};
}

// The owner's message for an event: { subject, message }, or null for one not told.
export function describe(evt) {
  const o = evt?.data?.object;
  if (!o || typeof o !== "object") return null;
  const meta = metaOf(o);
  if (meta.app && meta.app !== "workstub") return null;
  const who = meta.account || o.customer_email || `customer ${o.customer || "unknown"}`;
  const ping = (subject, message) => ({ subject: `Workstub: ${subject}`, message: message + "\n" });
  switch (evt.type) {
    case "invoice.paid": {
      const paid = money(o.amount_paid, o.currency);
      if (o.billing_reason === "subscription_create") return ping("subscription started", `${who} started ${PLAN}: ${paid} paid.`);
      if (o.billing_reason === "subscription_cycle") return ping("renewal paid", `${who} renewed ${PLAN}: ${paid} paid.`);
      return null;
    }
    case "invoice.payment_failed":
      return ping("payment failed", `${who}'s payment of ${money(o.amount_due, o.currency)} for ${PLAN} failed (attempt ${o.attempt_count || 1}).${o.next_payment_attempt ? ` Stripe tries again on ${day(o.next_payment_attempt)}.` : " Stripe won't try again."}`);
    case "customer.subscription.updated": {
      const before = evt.data.previous_attributes || {};
      const ends = o.cancel_at || (o.cancel_at_period_end ? o.current_period_end ?? o.items?.data?.[0]?.current_period_end : null);
      const newly = ("cancel_at_period_end" in before && !before.cancel_at_period_end && o.cancel_at_period_end) || ("cancel_at" in before && !before.cancel_at && o.cancel_at);
      return newly && ends ? ping("cancelled", `${who} cancelled ${PLAN}. It ends on ${day(ends)}.`) : null;
    }
    case "customer.subscription.deleted":
      return ping("cancelled", `${who}'s ${PLAN} ended (${o.status || "canceled"}).`);
    default:
      return null;
  }
}

// The webhook: verify, skip an event already published, publish. Returns { status, body }.
// pings: server/pings.mjs's (later, metric); store: the server's.
export function stripeWebhook({ secret, store, now, pings, log }) {
  return async function handle(raw, headers) {
    if (!verify(raw, headers["stripe-signature"], secret, now())) {
      pings.metric("StripeWebhookFailures", { Reason: "signature" });
      return { status: 400, body: { error: "That signature isn't Stripe's." } };
    }
    try {
      const evt = JSON.parse(raw);
      const msg = describe(evt);
      if (msg && (await store.put(`stripe-event#${evt.id}`, { at: new Date(now()).toISOString() }, Math.ceil((now() + 7 * 864e5) / 1000), { field: "at" }))) pings.later(msg.subject, msg.message);
      return { status: 200, body: { received: true } };
    } catch (e) {
      pings.metric("StripeWebhookFailures", { Reason: "processing" });
      log("Stripe webhook failed:", e);
      return { status: 500, body: { error: "Something went wrong on our side." } };
    }
  };
}
