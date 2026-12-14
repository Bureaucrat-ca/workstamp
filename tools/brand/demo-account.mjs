// A throwaway Workstub account for the README demo: a local server with fakes (server/dev.mjs
// --fake), one computer signed in, two weeks of sample sessions recorded this month through the
// real recorder, synced, assigned and summarized with the plugin's helper. Then it prints the
// environment a real Claude Code session needs to use it, and keeps the server running.
//   TMPDIR=<scratch> node tools/brand/demo-account.mjs <outdir>
// <outdir>/env.sh: WORKSTUB_* for the helper; <outdir>/plugin: this checkout as a plugin whose
// MCP server is the local one, signed in (a token from the server's own browser sign-in).
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, symlinkSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { startServer, user, signIn, accountApi } from "../../tests/blackbox/harness.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const OUT = process.argv[2];
if (!OUT) { console.error("usage: demo-account.mjs <outdir>"); process.exit(2); }
mkdirSync(OUT, { recursive: true });

const server = await startServer();
const u = user(server);
const email = "maya@lindqvist.example";
const signed = await signIn(server, u, email);
if (signed.code !== 0) throw new Error(signed.out);
const api = accountApi(server, u);
const ok = async (m, p, b) => { const r = await api(m, p, b); if (r.status >= 300) throw new Error(`${m} ${p}: ${JSON.stringify(r.body)}`); return r.body; };
await ok("PATCH", "/v1/settings", { name: "Maya Lindqvist", email, currency: "CAD", paymentTermsDays: 30, taxes: [{ name: "HST", rate: 13 }] });
await ok("PUT", "/v1/clients/Alderbrook", { rate: 120, currency: "CAD", email: "billing@alderbrook.example" });
await ok("PUT", "/v1/clients/Kestrel Labs", { rate: 95, currency: "USD", email: "ap@kestrel.example" });

// Sessions this month, the last ones today, in two client folders.
// DEMO_HOME: the folders live there instead, so the agent shows them as ~/alderbrook-shop.
const work = (name) => { if (!process.env.DEMO_HOME) return u.work(name); const p = join(process.env.DEMO_HOME, name); mkdirSync(p, { recursive: true }); return p; };
const shop = work("alderbrook-shop"), api2 = work("kestrel-api");
const now = new Date();
const at = (daysAgo, h, m = 0) => { const d = new Date(now); d.setDate(d.getDate() - daysAgo); d.setHours(h, m, 0, 0); return d; };
const sessions = [
  ["cart", shop, at(11, 9), 104, "Fixed cart totals rounding wrong for items sold by weight", "Alderbrook"],
  ["csv", shop, at(10, 13, 30), 76, "Added a CSV export of daily orders for the bookkeeper", "Alderbrook"],
  ["auth", api2, at(9, 10), 128, "Rotating API keys no longer logs out active clients", "Kestrel Labs"],
  ["perf", shop, at(8, 14), 92, "Product pages load about twice as fast on phones", "Alderbrook"],
  ["rate", api2, at(6, 9, 30), 141, "Rate limits per customer instead of per server", "Kestrel Labs"],
  ["stock", shop, at(4, 9), 133, "Stock levels sync from the warehouse every 15 minutes", "Alderbrook"],
  ["hooks", api2, at(3, 13), 87, "Webhook retries back off instead of hammering the endpoint", "Kestrel Labs"],
  ["refund", shop, at(1, 10), 88, "Partial refunds no longer refund the shipping twice", "Alderbrook"],
  ["gift", shop, at(0, 8, 30), 119, "Gift cards can be used together with discount codes", "Alderbrook"],
].filter(([, , start, minutes]) => start.getTime() + minutes * 60e3 < now.getTime() && start.getMonth() === now.getMonth());
for (const [id, cwd, start, minutes, , ] of sessions) u.record({ id: `demo-${id}`, cwd, start, minutes, files: [`src/${id}.js`, `src/${id}.test.js`] });
for (const [id, , , , summary, client] of sessions) {
  for (const args of [["assign", `demo-${id}`, client], ["summary", `demo-${id}`, summary]]) {
    const r = u.ws(...args);
    if (r.code !== 0) throw new Error(args.join(" ") + ": " + r.out);
  }
}
const synced = u.ws("sync");
if (synced.code !== 0) throw new Error(synced.out);
const sl = u.run({ env: { CLAUDE_CONFIG_DIR: join(OUT, "claude") } }, "statusline", "--install");
if (sl.code !== 0) throw new Error(sl.out);

// An MCP access token from the server's browser sign-in (OAuth with PKCE), for the plugin's MCP server.
const REDIRECT = "http://127.0.0.1:7777/callback";
// The dev server may close an idle kept-alive socket just as it is reused: try once more.
const again = (f) => f().catch(() => f());
const post = (path, body, type = "application/x-www-form-urlencoded", headers = {}) => again(() => fetch(server.url + path, { method: "POST", redirect: "manual", headers: { "Content-Type": type, ...headers }, body: typeof body === "string" ? body : new URLSearchParams(body).toString() }));
const reg = await (await post("/oauth/register", JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude Code" }), "application/json")).json();
const verifier = randomBytes(32).toString("base64url"), challenge = createHash("sha256").update(verifier).digest("base64url");
const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s", resource: server.url + "/mcp" });
const page = await again(() => fetch(`${server.url}/oauth/authorize?${q}`, { redirect: "manual" }));
const nonce = /name="nonce" value="([^"]+)"/.exec(await page.text())[1];
const cookie = page.headers.get("set-cookie").split(";")[0];
await post("/oauth/authorize", { nonce, email }, undefined, { Cookie: cookie });
const mail = await (await server.fake("/fake/mail?to=" + encodeURIComponent(email))).json();
const back = await post("/oauth/authorize", { nonce, email, code: mail.code }, undefined, { Cookie: cookie });
const code = new URL(back.headers.get("location")).searchParams.get("code");
const tok = await (await post("/oauth/token", { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: reg.client_id, code_verifier: verifier })).json();
if (!tok.access_token) throw new Error(JSON.stringify(tok));

// This checkout as a plugin, its manifest pointing the MCP server at the local one.
const plugin = join(OUT, "plugin");
rmSync(plugin, { recursive: true, force: true });
mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
for (const f of readdirSync(ROOT)) if (![".claude-plugin", ".git", "node_modules", ".env", ".env.meta.json"].includes(f)) symlinkSync(join(ROOT, f), join(plugin, f));
const manifest = JSON.parse(readFileSync(join(ROOT, ".claude-plugin/plugin.json"), "utf8"));
manifest.mcpServers.workstub = { type: "http", url: server.url + "/mcp", headers: { Authorization: "Bearer " + tok.access_token } };
writeFileSync(join(plugin, ".claude-plugin/plugin.json"), JSON.stringify(manifest, null, 2));

const env = { WORKSTUB_HOME: u.env.WORKSTUB_HOME, WORKSTUB_API: server.url, WORKSTUB_PUBLIC_KEY: server.pub, WORKSTUB_DEV: "1" };
writeFileSync(join(OUT, "env.sh"), Object.entries(env).map(([k, v]) => `export ${k}='${v}'`).join("\n") + `\nexport DEMO_CWD='${shop}'\n`);
console.log(`ready ${OUT} (${sessions.length} sessions synced: ${synced.out.trim()})`);
process.on("SIGTERM", () => { server.stop(); process.exit(0); });
setInterval(() => {}, 1 << 30);
