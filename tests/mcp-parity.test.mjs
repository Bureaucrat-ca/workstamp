// The agent can do what the app does: every API route the app calls (site/ws/*.js, site/chats.js)
// is reached by some MCP tool (server/mcp.mjs), apart from the UI-only ones below, each with why.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { mcpResponse } from "../server/mcp.mjs";

const ROOT = new URL("../", import.meta.url).pathname;

const UI_ONLY = {
  "POST /api/portal": "plan and payment: Stripe's portal",
  "POST /api/logout": "signing out of the website",
  "GET /api/connections": "the apps signed in, the agent among them: managing its own sign-in",
  "DELETE /api/connections/:x": "the apps signed in, the agent among them: managing its own sign-in",
  "GET /api/apikeys": "API keys are credentials: made and shown once in the browser, never in a chat",
  "POST /api/apikeys": "API keys are credentials: made and shown once in the browser, never in a chat",
  "DELETE /api/apikeys/:x": "API keys are credentials: made and shown once in the browser, never in a chat",
  "GET /api/account/export": "a file download of everything the account holds; each part is read by the tools",
  "POST /api/account/delete": "deleting the account",
};

// The app's calls: call("METHOD", "/v1/…"), api("METHOD", "/api/…") and fresh("METHOD", "/v1/…")
// (a change that needs a recent sign-in), path parameters as :x.
function appRoutes() {
  const files = [...readdirSync(join(ROOT, "site/ws")).map((f) => join("site/ws", f)), "site/chats.js"].filter((f) => f.endsWith(".js"));
  const routes = new Set();
  for (const f of files) {
    const src = readFileSync(join(ROOT, f), "utf8");
    for (const [, method, quoted, templated, concat] of src.matchAll(/\b(?:call|api|fresh)\("(GET|POST|PUT|PATCH|DELETE)", (?:"([^"]+)"|`([^`]+)`)(\s*\+)?/g)) {
      let path = quoted ?? templated.replace(/\/\$\{[^}]*\}/g, "/:x").replace(/\$\{[^}]*\}/g, "");
      if (concat) path += ":x";
      routes.add(`${method} ${path.split("?")[0]}`);
    }
  }
  return routes;
}

// A value its schema accepts: the first choice, a date where a date goes.
function sample(s) {
  if (s.anyOf) return sample(s.anyOf[0]);
  if ("const" in s) return s.const;
  if (s.enum) return s.enum[0];
  if (s.type === "string") return s.pattern?.includes("\\d{4}") ? "2026-12-01" : "x";
  if (s.type === "number" || s.type === "integer") return 1;
  if (s.type === "boolean") return true;
  if (s.type === "array") return s.minItems ? [sample(s.items)] : [];
  if (s.type === "object") return Object.fromEntries((s.required || []).map((k) => [k, sample(s.properties[k])]));
  return null;
}

async function rpc(run, id, method, params) {
  const req = new Request("http://x/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
  return (await (await mcpResponse(req, run)).json()).result;
}

// Each tool called with its required inputs, then with every input: the routes it reaches.
async function toolRoutes() {
  const reached = new Set();
  const run = async (method, path) => { reached.add(`${method} ${path}`); return { chats: [{ session: "x" }], documents: [], document: { id: "d" }, files: [] }; };
  const { tools } = await rpc(run, 1, "tools/list");
  for (const t of tools) {
    const schema = t.inputSchema || { type: "object" };
    const all = { ...schema, required: Object.keys(schema.properties || {}) };
    for (const s of [schema, all]) await rpc(run, 2, "tools/call", { name: t.name, arguments: sample(s) });
  }
  return [...reached];
}

test("every route the app calls is reached by an MCP tool, or is UI-only with a reason", async () => {
  const app = appRoutes();
  assert.ok(app.size > 10, "the app's calls were found");
  const reached = await toolRoutes();
  const matches = (route) => { const [m, p] = route.split(" "); const re = new RegExp(`^${m} ${p.replace(/:x/g, "[^/]+")}$`); return reached.some((r) => re.test(r)); };
  const missing = [...app].filter((r) => !UI_ONLY[r] && !matches(r));
  assert.deepEqual(missing, [], "the app does these and no MCP tool does");
  assert.deepEqual(Object.keys(UI_ONLY).filter((r) => !app.has(r)), [], "UI-only routes the app no longer calls");
  assert.deepEqual(Object.keys(UI_ONLY).filter((r) => r.includes(" /v1/")), [], "the account's book (/v1) is never UI-only");
});
