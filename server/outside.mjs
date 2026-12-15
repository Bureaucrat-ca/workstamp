// The outside world in production: Stripe over HTTPS, email through Amazon SES, storage in
// DynamoDB. server/fakes.mjs has the same shapes for tests.
import { randomBytes } from "node:crypto";

const STRIPE = "https://api.stripe.com/v1";

export function realStripe(key = process.env.STRIPE_SECRET_KEY) {
  async function call(path, form, method = form ? "POST" : "GET") {
    const res = await fetch(STRIPE + path, {
      method,
      headers: { Authorization: "Bearer " + key, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const body = await res.json();
    if (!res.ok) throw new Error("Stripe " + path + ": " + (body.error?.message ?? res.status));
    return body;
  }
  const customersFor = async (email) => (await call("/customers?limit=10&email=" + encodeURIComponent(email))).data;
  const managed = () => (process.env.STRIPE_MANAGED_PAYMENTS === "on" ? { "managed_payments[enabled]": "true" } : {});
  return {
    async subscriptionsFor(email) {
      const out = [];
      for (const c of await customersFor(email)) {
        const subs = (await call(`/subscriptions?customer=${c.id}&status=all&limit=20`)).data;
        for (const s of subs) {
          const item = s.items.data[0];
          // The plan is the first part of the price's lookup key (solo_a_month), set by scripts/stripe_setup.mjs.
          // A price whose key moved to a newer price: its product's metadata.plan.
          const price = item?.price;
          const plan = price?.lookup_key?.split("_")[0] ?? (typeof price?.product === "string" ? (await call("/products/" + price.product)).metadata?.plan : price?.product?.metadata?.plan) ?? null;
          out.push({ id: s.id, status: s.status, plan, seats: item?.quantity ?? 1, periodEnd: (s.current_period_end ?? item?.current_period_end ?? 0) * 1000 });
        }
      }
      return out;
    },
    async checkout({ email, lookupKey, seats, success, cancel }) {
      const price = (await call("/prices?active=true&lookup_keys[]=" + lookupKey)).data[0];
      if (!price) throw new Error("No Stripe price " + lookupKey + ": run scripts/stripe_setup.mjs");
      const [customer] = await customersFor(email);
      const session = await call("/checkout/sessions", {
        mode: "subscription",
        ...(customer ? { customer: customer.id } : { customer_email: email }),
        "line_items[0][price]": price.id,
        "line_items[0][quantity]": String(seats),
        "subscription_data[metadata][account]": email,
        "subscription_data[metadata][app]": "workstub",
        ...managed(),
        success_url: success,
        cancel_url: cancel,
      });
      return session.url;
    },
    // Ends a subscription now, not at the period's end (DELETE /v1/subscriptions/:id).
    async cancelSubscription(id) { await call(`/subscriptions/${encodeURIComponent(id)}`, undefined, "DELETE"); },
    async portal(email, back) {
      const [customer] = await customersFor(email);
      if (!customer) return null;
      return (await call("/billing_portal/sessions", { customer: customer.id, return_url: back })).url;
    },
  };
}

// What goes into a header must be one line, so no value can add headers or parts: addresses must
// be plain addresses (no CR, LF, quotes, commas or angle brackets), file names keep only safe
// characters, and a message goes to at most MAX_RECIPIENTS addresses.
export const MAX_RECIPIENTS = 8;
const ADDRESS = /^[^\s@"'<>,;:\\()[\]]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i;
export function recipients(to, cc) {
  const all = [to, ...[cc ?? []].flat()];
  if (all.length > MAX_RECIPIENTS) throw new Error(`mail: at most ${MAX_RECIPIENTS} recipients`);
  for (const a of all) if (typeof a !== "string" || !ADDRESS.test(a)) throw new Error("mail: not a plain email address");
  return all;
}
export const safeName = (n) => String(n).replace(/[^\w.-]/g, "_").slice(0, 120) || "file";

// Plain text mail, or with attachments a MIME message ({ name, data: base64 }). cc: an address or a
// list. html: the same message as HTML, beside the text (multipart/alternative).
export function mime({ from, to, cc, replyTo, subject, text, html, attachments }) {
  recipients(to, cc);
  if (replyTo) recipients(replyTo);
  const b = "ws-" + randomBytes(12).toString("hex"), alt = "wsa-" + randomBytes(12).toString("hex");
  const wrap = (s) => s.replace(/.{1,76}/g, "$&\r\n");
  const type = (n) => (n.endsWith(".pdf") ? "application/pdf" : n.endsWith(".xlsx") ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : n.endsWith(".html") ? "text/html" : n.endsWith(".csv") ? "text/csv" : "text/markdown");
  const subj = /^[\x20-\x7e]*$/.test(subject) ? subject : `=?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`;
  return [
    `From: ${from}`, `To: ${to}`, ...(cc?.length ? [`Cc: ${[cc].flat().join(", ")}`] : []), ...(replyTo ? [`Reply-To: ${replyTo}`] : []), `Subject: ${subj}`, "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${b}"`, "",
    ...(html
      ? [`--${b}`, `Content-Type: multipart/alternative; boundary="${alt}"`, "",
        `--${alt}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(Buffer.from(text).toString("base64")),
        `--${alt}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(Buffer.from(html).toString("base64")), `--${alt}--`, ""]
      : [`--${b}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(Buffer.from(text).toString("base64"))]),
    ...attachments.map((a) => ({ ...a, name: safeName(a.name), data: String(a.data).replace(/[^A-Za-z0-9+/=]/g, "") })).flatMap((a) => [`--${b}`, `Content-Type: ${type(a.name)}; name="${a.name}"`, `Content-Disposition: attachment; filename="${a.name}"`, "Content-Transfer-Encoding: base64", "", wrap(a.data)]),
    `--${b}--`, "",
  ].join("\r\n");
}

export async function sesMail() {
  const { SESv2Client, SendEmailCommand } = await import("@aws-sdk/client-sesv2");
  const ses = new SESv2Client({ region: process.env.AWS_REGION || "ca-central-1" });
  const from = process.env.MAIL_FROM || "Workstub <hello@workstub.dev>";
  return (to, subject, text, attachments = [], { cc, replyTo, html } = {}) => {
    recipients(to, cc);
    if (replyTo) recipients(replyTo);
    subject = String(subject).replace(/[\r\n]+/g, " ");
    return ses.send(new SendEmailCommand(attachments.length
      ? { Destination: { ToAddresses: [to], ...(cc?.length ? { CcAddresses: [cc].flat() } : {}) }, Content: { Raw: { Data: Buffer.from(mime({ from, to, cc, replyTo, subject, text, html, attachments })) } } }
      : { FromEmailAddress: from, Destination: { ToAddresses: [to] }, ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}), Content: { Simple: { Subject: { Data: subject }, Body: { Text: { Data: text }, ...(html ? { Html: { Data: html } } : {}) } } } }));
  };
}

// DynamoDB: one table, key "pk", TTL attribute "expires" (seconds).
export async function dynamoStore(table = process.env.WORKSTUB_TABLE) {
  const { DynamoDBClient, GetItemCommand, PutItemCommand, DeleteItemCommand, UpdateItemCommand } = await import("@aws-sdk/client-dynamodb");
  const db = new DynamoDBClient({ region: process.env.AWS_REGION || "ca-central-1" });
  return {
    async get(pk) {
      const r = await db.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk } }, ConsistentRead: true }));
      if (!r.Item) return null;
      const expires = Number(r.Item.expires?.N ?? 0);
      if (expires && expires * 1000 < Date.now()) return null;
      return { ...JSON.parse(r.Item.v.S), expires };
    },
    // guard: { field, expect }: the field is also kept as its own attribute, and the write only
    // happens if the stored item has none, or (expect given) it equals expect. Returns false when refused.
    async put(pk, value, expires, guard) {
      const Item = { pk: { S: pk }, v: { S: JSON.stringify(value) }, ...(expires ? { expires: { N: String(expires) } } : {}) };
      const cond = {};
      if (guard) {
        if (value[guard.field] != null) Item[guard.field] = { S: String(value[guard.field]) };
        Object.assign(cond, {
          ConditionExpression: guard.expect == null ? "attribute_not_exists(#g)" : "attribute_not_exists(#g) OR #g = :e",
          ExpressionAttributeNames: { "#g": guard.field },
          ...(guard.expect == null ? {} : { ExpressionAttributeValues: { ":e": { S: String(guard.expect) } } }),
        });
      }
      try { await db.send(new PutItemCommand({ TableName: table, Item, ...cond })); }
      catch (e) { if (e.name === "ConditionalCheckFailedException") return false; throw e; }
      return true;
    },
    async del(pk) {
      await db.send(new DeleteItemCommand({ TableName: table, Key: { pk: { S: pk } } }));
    },
    // Deletes and returns what was there, in one step: a single-use item can't be used twice.
    async take(pk) {
      const r = await db.send(new DeleteItemCommand({ TableName: table, Key: { pk: { S: pk } }, ReturnValues: "ALL_OLD" }));
      const expires = Number(r.Attributes?.expires?.N ?? 0);
      if (!r.Attributes || (expires && expires * 1000 < Date.now())) return null;
      return { ...JSON.parse(r.Attributes.v.S), expires };
    },
    async incr(pk, expires) {
      const r = await db.send(new UpdateItemCommand({
        TableName: table, Key: { pk: { S: pk } },
        UpdateExpression: "ADD n :one SET expires = :e", ExpressionAttributeValues: { ":one": { N: "1" }, ":e": { N: String(expires) } }, ReturnValues: "UPDATED_NEW",
      }));
      return Number(r.Attributes.n.N);
    },
    async addToSet(pk, item) {
      await db.send(new UpdateItemCommand({ TableName: table, Key: { pk: { S: pk } }, UpdateExpression: "ADD members :m", ExpressionAttributeValues: { ":m": { SS: [item] } } }));
    },
    async removeFromSet(pk, item) {
      await db.send(new UpdateItemCommand({ TableName: table, Key: { pk: { S: pk } }, UpdateExpression: "DELETE members :m", ExpressionAttributeValues: { ":m": { SS: [item] } } }));
    },
    async members(pk) {
      const r = await db.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk } }, ConsistentRead: true }));
      return r.Item?.members?.SS || [];
    },
  };
}

// S3: the encrypted session records (bucket from WORKSTUB_BUCKET, encrypted at rest; versioning
// suspended, old versions expire: scripts/aws_setup.py).
export async function s3Blobs(bucket = process.env.WORKSTUB_BUCKET) {
  const { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, ListObjectVersionsCommand, DeleteObjectsCommand } = await import("@aws-sdk/client-s3");
  const s3 = new S3Client({ region: process.env.AWS_REGION || "ca-central-1" });
  return {
    async put(key, data) { await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ServerSideEncryption: "AES256" })); },
    async get(key) {
      try { return Buffer.from(await (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body.transformToByteArray()); }
      catch (e) { if (e.name === "NoSuchKey") return null; throw e; }
    },
    async list(prefix) {
      const out = [];
      let token;
      do {
        const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of r.Contents || []) out.push({ key: o.Key, bytes: o.Size });
        token = r.NextContinuationToken;
      } while (token);
      return out;
    },
    // Every version and delete marker under the prefix, so nothing can be recovered; returns how
    // many objects (current or past) there were.
    async removeAll(prefix) {
      const keys = new Set();
      for (;;) {
        const r = await s3.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: prefix, MaxKeys: 1000 }));
        const all = [...(r.Versions || []), ...(r.DeleteMarkers || [])];
        if (!all.length) return keys.size;
        for (const v of r.Versions || []) keys.add(v.Key);
        const d = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: all.map((v) => ({ Key: v.Key, VersionId: v.VersionId })), Quiet: true } }));
        if (d.Errors?.length) throw new Error(`S3 delete failed: ${d.Errors[0].Code}`);
      }
    },
    // One object, every version and delete marker of it, and not the others whose names start
    // the same; returns 1 if it was there.
    async remove(key) {
      const mine = [];
      let KeyMarker, VersionIdMarker;
      do {
        const r = await s3.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: key, KeyMarker, VersionIdMarker }));
        mine.push(...[...(r.Versions || []), ...(r.DeleteMarkers || [])].filter((v) => v.Key === key));
        ({ NextKeyMarker: KeyMarker, NextVersionIdMarker: VersionIdMarker } = r.IsTruncated ? r : {});
      } while (KeyMarker);
      for (let i = 0; i < mine.length; i += 1000) {
        const d = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: mine.slice(i, i + 1000).map((v) => ({ Key: v.Key, VersionId: v.VersionId })), Quiet: true } }));
        if (d.Errors?.length) throw new Error(`S3 delete failed: ${d.Errors[0].Code}`);
      }
      return mine.length ? 1 : 0;
    },
  };
}

// AWS KMS: the key that wraps payment details' data keys (alias/workstub-payment, rotated yearly,
// used only by the API's role: scripts/aws_setup.py; WORKSTUB_PAYMENT_KEY names it). The same
// interface as server/payment.mjs localKeys. The account is the encryption context: a data key
// opens only for the account it was made for. sdk: the client's classes (tests pass fakes).
export async function kmsKeys(keyId = process.env.WORKSTUB_PAYMENT_KEY, sdk = null) {
  if (!keyId) throw new Error("WORKSTUB_PAYMENT_KEY isn't set: run scripts/aws_setup.py");
  const { KMSClient, GenerateDataKeyCommand, DecryptCommand } = sdk || (await import("@aws-sdk/client-kms"));
  const kms = new KMSClient({ region: process.env.AWS_REGION || "ca-central-1" });
  return {
    async generate(context) {
      const r = await kms.send(new GenerateDataKeyCommand({ KeyId: keyId, KeySpec: "AES_256", EncryptionContext: context }));
      return { plaintext: Buffer.from(r.Plaintext), wrapped: Buffer.from(r.CiphertextBlob).toString("base64") };
    },
    async unwrap(wrapped, context) {
      const r = await kms.send(new DecryptCommand({ KeyId: keyId, CiphertextBlob: Buffer.from(wrapped, "base64"), EncryptionContext: context }));
      return Buffer.from(r.Plaintext);
    },
  };
}

// The alerts topic (SNS "workstub-alerts", WORKSTUB_ALERTS_TOPIC: scripts/aws_setup.py), as
// server/pings.mjs publishes to it. Without a topic, nothing is sent.
// An SNS subject is one line of printable ASCII, under 100 characters.
export const snsSubject = (s) => String(s).replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7e]/g, "?").slice(0, 99);
export async function snsPublisher(topic = process.env.WORKSTUB_ALERTS_TOPIC) {
  if (!topic) return async () => {};
  const { SNSClient, PublishCommand } = await import("@aws-sdk/client-sns");
  const sns = new SNSClient({ region: process.env.AWS_REGION || "ca-central-1" });
  return async ({ subject, message }) => { await sns.send(new PublishCommand({ TopicArn: topic, Subject: snsSubject(subject), Message: String(message).slice(0, 200_000) })); };
}

// How many times the helper's binaries were downloaded from the GitHub releases (bin/workstub
// fetches them), all releases together: public, so no token is needed; GITHUB_TOKEN raises the
// rate limit. The checksums file isn't counted.
export function githubDownloads({ fetchFn = fetch, token = process.env.GITHUB_TOKEN, repo = "bureaucrat-ca/workstub" } = {}) {
  return async () => {
    let total = 0;
    for (let page = 1; ; page++) {
      const res = await fetchFn(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "workstub-api", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`GitHub releases: ${res.status}`);
      const list = await res.json();
      for (const r of list) for (const a of r.assets || []) if (a.name.startsWith("workstub-")) total += a.download_count || 0;
      if (list.length < 100) return total;
    }
  };
}
