// Local server: the site (site/) and the API on one port, like workstamp.dev.
//   node server/dev.mjs [port] --fake       fakes for Stripe, email and storage (tests use this)
//   node --env-file=.env server/dev.mjs     real Stripe sandbox and SES, memory storage
// Prints "listening <url>" and, in fake mode, the public key the CLI must trust.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { api, isWeb, respond } from "./app.mjs";
import { privateKeyObject, rawPublicKey } from "../lib/tokens.mjs";

const fake = process.argv.includes("--fake");
const port = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? 8790);
const root = new URL("../site/", import.meta.url).pathname;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };

let deps, page = () => false, setBase = () => {};
if (fake) {
  ({ deps, page, setBase } = (await import("./fakes.mjs")).installFakes());
} else {
  const { realStripe, sesMail } = await import("./outside.mjs");
  const { memoryStore, memoryBlobs } = await import("./fakes.mjs");
  deps = { store: memoryStore(), blobs: memoryBlobs(), stripe: realStripe(), mail: await sesMail(), alertTo: process.env.ALERT_EMAIL, key: privateKeyObject(process.env.WORKSTAMP_SIGNING_KEY) };
}
const pub = rawPublicKey(deps.key);
let handle, site; // set once the port is known (port 0 picks a free one)

function serveFile(path, res) {
  let p = normalize(join(root, decodeURIComponent(path)));
  if (!p.startsWith(root)) { res.writeHead(403); return res.end(); }
  if (p.endsWith("/")) p += "index.html";
  if (!existsSync(p) && existsSync(p + ".html")) p += ".html";
  if (/^\/v\/[A-Za-z0-9_-]+$/.test(path)) p = join(root, "v.html");
  if (!existsSync(p) || !statSync(p).isFile()) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("Not found"); }
  let body = readFileSync(p);
  // The pages trust the production key; a local server signs with its own.
  if (p.endsWith(".html")) body = Buffer.from(body.toString().replaceAll("FeWte-X2w9Q9SQHHR9vE0P6PyTs2HScGTG4oEd-dKJ0", pub));
  res.writeHead(200, { "Content-Type": TYPES[extname(p)] || "application/octet-stream" });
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
    if (req.url.startsWith("/api/") || req.url.startsWith("/v1/")) {
      const out = await respond(handle, { method: req.method, url: req.url, headers: req.headers, rawBody: Buffer.concat(chunks).toString(), ip: req.socket.remoteAddress }, site);
      res.writeHead(out.status, out.headers);
      return res.end(out.body);
    }
    serveFile(new URL(req.url, "http://x").pathname, res);
  });
});
server.listen(port, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  site = url;
  handle = api({ ...deps, site: url });
  setBase(url);
  console.log(`listening ${url}`);
  console.log(`public-key ${pub}`);
});
