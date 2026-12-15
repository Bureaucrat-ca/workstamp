// Local server: the site (site/) and the API on one port, like workstub.dev.
//   node server/dev.mjs [port] --fake       fakes for Stripe, email and storage (tests use this)
//   node --env-file=.env server/dev.mjs     real Stripe sandbox and SES, memory storage
// Prints "listening <url>" and, in fake mode, the public key the CLI must trust.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { api, isWeb, respond } from "./app.mjs";
import { privateKeyObject, rawPublicKey } from "../lib/tokens.mjs";
import { GET as geo } from "../site/api/geo.js";

const fake = process.argv.includes("--fake");
const port = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? 8790);
const root = new URL("../site/", import.meta.url).pathname;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };

let deps, page = () => false, setBase = () => {};
if (fake) {
  ({ deps, page, setBase } = (await import("./fakes.mjs")).installFakes());
} else {
  const { realStripe, sesMail } = await import("./outside.mjs");
  const { memoryStore, memoryBlobs, recordingPublisher } = await import("./fakes.mjs");
  const { localKeys } = await import("./payment.mjs");
  // Pings are recorded, never published: no AWS from a local server. Payment details: the local
  // key provider (no KMS on this computer).
  deps = { store: memoryStore(), blobs: memoryBlobs(), stripe: realStripe(), mail: await sesMail(), publish: recordingPublisher().publish, stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET, alertTo: process.env.ALERT_EMAIL, key: privateKeyObject(process.env.WORKSTUB_SIGNING_KEY), googleClientId: process.env.GOOGLE_CLIENT_ID, paymentKeys: localKeys() };
}
const pub = rawPublicKey(deps.key);
let handle, site; // set once the port is known (port 0 picks a free one)

// The headers site/vercel.json gives the site's pages (Content-Security-Policy and the rest), so
// the black-box browser tests run the pages under them. Sources there are path-to-regexp; the
// ones used are plain regexes once ":" params are absent.
const HEADERS = JSON.parse(readFileSync(join(root, "vercel.json"))).headers;
const siteHeaders = (path) => Object.fromEntries(HEADERS.filter((h) => new RegExp(`^${h.source}$`).test(path)).flatMap((h) => h.headers.map((x) => [x.key, x.value])));

function serveFile(path, res) {
  let p = normalize(join(root, decodeURIComponent(path)));
  if (!p.startsWith(root)) { res.writeHead(403); return res.end(); }
  if (p.endsWith("/")) p += "index.html";
  // Clean URLs, as Vercel serves them: /docs is docs.html, even beside a docs/ folder.
  if ((!existsSync(p) || statSync(p).isDirectory()) && existsSync(p + ".html")) p += ".html";
  if (!existsSync(p) || !statSync(p).isFile()) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("Not found"); }
  let body = readFileSync(p);
  // The pages trust the production key; a local server signs with its own.
  if (/\.(html|js)$/.test(p)) body = Buffer.from(body.toString().replaceAll("FeWte-X2w9Q9SQHHR9vE0P6PyTs2HScGTG4oEd-dKJ0", pub));
  res.writeHead(200, { "Content-Type": TYPES[extname(p)] || "application/octet-stream", ...siteHeaders(path) });
  res.end(body);
}

const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    if (fake && req.url === "/fake/schedule") { const out = await handle.schedule(() => {}); res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(out)); }
    if (fake && req.url.startsWith("/fake/") && page(req.url, res) !== false) return;
    if (isWeb(new URL(req.url, "http://x").pathname)) {
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks);
      const out = await handle.web(new Request(site + req.url, { method: req.method, headers: req.headers, body }), req.socket.remoteAddress);
      res.writeHead(out.status, Object.fromEntries(out.headers));
      return res.end(Buffer.from(await out.arrayBuffer()));
    }
    // Vercel's function, not the API (site/vercel.json routes it first).
    if (new URL(req.url, "http://x").pathname === "/api/geo") {
      const out = geo(new Request(site + req.url, { headers: req.headers }));
      res.writeHead(out.status, Object.fromEntries(out.headers));
      return res.end(await out.text());
    }
    if (req.url.startsWith("/api/") || req.url.startsWith("/v1/")) {
      const out = await respond(handle, { method: req.method, url: req.url, headers: req.headers, rawBody: Buffer.concat(chunks).toString(), ip: req.socket.remoteAddress }, site);
      res.writeHead(out.status, out.headers);
      return res.end(out.body);
    }
    serveFile(new URL(req.url, "http://x").pathname, res);
  });
});
// Idle connections are closed by the client, never here: with Node's 5 s idle timeout, a busy
// client could send a request on a connection just as the server closed it ("fetch failed").
server.keepAliveTimeout = 0;
server.listen(port, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  site = url;
  handle = api({ ...deps, site: url });
  setBase(url);
  console.log(`listening ${url}`);
  console.log(`public-key ${pub}`);
});
