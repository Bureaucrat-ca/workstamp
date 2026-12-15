// The API on AWS Lambda (scripts/aws_setup.py), behind workstub.dev/api/* (a Vercel rewrite).
// Same handler as the local server; storage in DynamoDB, mail through SES, real Stripe.
import { api, isWeb, respond } from "./app.mjs";
import { dynamoStore, githubDownloads, kmsKeys, realStripe, s3Blobs, sesMail, snsPublisher } from "./outside.mjs";
import { timingSafeEqual } from "node:crypto";
import { privateKeyObject } from "../lib/tokens.mjs";

const SITE = "https://workstub.dev";
let handle, kms;

// The sign-in tokens' own key (docs/keys.md), once WORKSTUB_AUTH_KEY is set.
const authKeys = () => (process.env.WORKSTUB_AUTH_KEY ? { authKey: privateKeyObject(process.env.WORKSTUB_AUTH_KEY), authKid: process.env.WORKSTUB_AUTH_KID || "a1", authSince: Number(process.env.WORKSTUB_AUTH_KEY_SINCE) || 0 } : {});

// Only Vercel may call the function URL: its routes (site/vercel.json) add the header
// x-workstub-origin with a secret (WORKSTUB_ORIGIN_SECRET, set on both). A request without it
// came straight to the function URL: refused. Until the secret is set, everything is let in (the
// old behaviour), so the two sides can be deployed in either order.
export const ORIGIN_HEADER = "x-workstub-origin";
export function fromVercel(headers, secret = process.env.WORKSTUB_ORIGIN_SECRET) {
  if (!secret) return true;
  const got = Buffer.from(String(headers[ORIGIN_HEADER] || "")), want = Buffer.from(secret);
  return got.length === want.length && timingSafeEqual(got, want);
}

// Who's asking. Through Vercel, x-forwarded-for is the visitor's address: Vercel sets it and
// drops whatever the visitor sent (vercel.com/docs/headers/request-headers). Without the origin
// secret configured, it is the old guess; with it, a direct caller never gets this far.
export function clientIp(event) {
  const fwd = event.headers?.["x-forwarded-for"] || event.headers?.["X-Forwarded-For"];
  return (fwd && fwd.split(",")[0].trim()) || event.requestContext?.http?.sourceIp || "?";
}

export async function handler(event) {
  const scheduled = event.source === "aws.events" || event.workstub === "schedule";
  const headers = {};
  for (const [k, v] of Object.entries(event.headers ?? {})) headers[k.toLowerCase()] = v;
  // Refused before anything else runs (an EventBridge event isn't a request: no header).
  if (!scheduled && !fromVercel(headers)) return { statusCode: 403, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Use https://workstub.dev." }) };
  delete headers[ORIGIN_HEADER]; // the secret goes no further
  // Payment details' key (KMS, WORKSTUB_PAYMENT_KEY), made when first needed; until the variable is
  // set, payment details can't be kept (503).
  const paymentKeys = process.env.WORKSTUB_PAYMENT_KEY ? () => (kms ||= kmsKeys()) : null;
  handle ||= api({ store: await dynamoStore(), blobs: await s3Blobs(), stripe: realStripe(), mail: await sesMail(), alertTo: process.env.ALERT_EMAIL, key: privateKeyObject(process.env.WORKSTUB_SIGNING_KEY), ...authKeys(), googleClientId: process.env.GOOGLE_CLIENT_ID, site: SITE, paymentKeys, ...(await pingDeps()) });
  // Pings still being published (server/pings.mjs) are waited for, briefly, before the function
  // returns: once it has, Lambda may freeze it with them half sent.
  try { return await answer(event, headers, scheduled); } finally { await handle.flush(scheduled ? 10_000 : 1000); }
}

// The owner's pings: the alerts topic, the releases' download count, Stripe's webhook secret.
const pingDeps = async () => ({ publish: await snsPublisher(), downloads: githubDownloads(), stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET });

async function answer(event, headers, scheduled) {
  // The daily delivery run (an EventBridge schedule) arrives as an event, not a request.
  if (scheduled) return handle.schedule();
  const path = event.rawPath ?? "/";
  if (isWeb(path)) return web(event, headers);
  const rawBody = event.body ? Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8").toString() : "";
  const out = await respond(handle, {
    method: event.requestContext?.http?.method ?? "GET",
    url: (event.rawPath ?? "/") + (event.rawQueryString ? "?" + event.rawQueryString : ""),
    headers, rawBody, ip: clientIp(event),
  }, SITE);
  return { statusCode: out.status, headers: out.headers, body: out.body };
}

// The MCP server and its sign-in work on web Requests: build one from the event, answer with the
// Response. Cookies go in their own field, as function URLs expect.
async function web(event, headers) {
  const method = event.requestContext?.http?.method ?? "GET";
  const body = event.body && method !== "GET" ? Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8") : undefined;
  if (event.cookies?.length) headers.cookie = event.cookies.join("; ");
  const url = SITE + event.rawPath + (event.rawQueryString ? "?" + event.rawQueryString : "");
  const res = await handle.web(new Request(url, { method, headers, body }), clientIp(event));
  const out = Object.fromEntries([...res.headers].filter(([k]) => k !== "set-cookie"));
  const cookies = res.headers.getSetCookie();
  return { statusCode: res.status, headers: out, body: await res.text(), ...(cookies.length ? { cookies } : {}) };
}
