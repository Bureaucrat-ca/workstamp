// The API on AWS Lambda (scripts/aws_setup.py), behind workstamp.dev/api/* (a Vercel rewrite).
// Same handler as the local server; storage in DynamoDB, mail through SES, real Stripe.
import { api, respond } from "./app.mjs";
import { dynamoStore, realStripe, s3Blobs, sesMail } from "./outside.mjs";
import { privateKeyObject } from "../lib/tokens.mjs";

const SITE = "https://workstamp.dev";
let handle;

// Who's asking: the visitor's address as Vercel forwards it, else the caller's own. A caller
// could forge the header, so per-address limits are backed by per-email and global ones.
export function clientIp(event) {
  const fwd = event.headers?.["x-forwarded-for"] || event.headers?.["X-Forwarded-For"];
  return (fwd && fwd.split(",")[0].trim()) || event.requestContext?.http?.sourceIp || "?";
}

export async function handler(event) {
  handle ||= api({ store: await dynamoStore(), blobs: await s3Blobs(), stripe: realStripe(), mail: await sesMail(), key: privateKeyObject(process.env.WORKSTAMP_SIGNING_KEY), site: SITE });
  // The daily delivery run (an EventBridge schedule) arrives as an event, not a request.
  if (event.source === "aws.events" || event.workstamp === "schedule") return handle.schedule();
  const headers = {};
  for (const [k, v] of Object.entries(event.headers ?? {})) headers[k.toLowerCase()] = v;
  const rawBody = event.body ? Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8").toString() : "";
  const out = await respond(handle, {
    method: event.requestContext?.http?.method ?? "GET",
    url: (event.rawPath ?? "/") + (event.rawQueryString ? "?" + event.rawQueryString : ""),
    headers, rawBody, ip: clientIp(event),
  }, SITE);
  return { statusCode: out.status, headers: out.headers, body: out.body };
}
