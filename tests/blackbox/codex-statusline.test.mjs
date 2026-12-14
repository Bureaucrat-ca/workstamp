// Codex's status line as a user gets it: the helper as the local MCP server Codex starts
// (`statusline --mcp`), showing what the last sync kept and, while Codex is open, asking the
// account again once the figures are 5 minutes old.
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, signIn, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const URI = "ui://workstub/statusline";
const ok = async (r) => { const x = await r; assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body; };

test("Codex's status line: today's and this cycle's hours and earnings, from the last sync, refreshed from the account every 5 minutes, amounts hidden when asked", async () => {
  const u = user(server);
  await signIn(server, u, "codex-line@example.com");
  const api = accountApi(server, u);
  const day = server.now().toLocaleDateString("en-CA");
  await ok(api("PUT", "/v1/clients/acme", { rate: 100 }));
  await ok(api("POST", "/v1/entries", { client: "acme", date: day, hours: 2, description: "Review" }));
  // This computer's work is for acme: it keeps acme's figures (each computer keeps only its own clients').
  assert.equal(u.ws("assign", "--computer", "acme").code, 0);
  assert.equal(u.ws("sync").code, 0);

  // What Codex sends: start, then a read with its own state attached; one JSON-RPC message a line.
  const read = () => {
    const input = [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex-tui", version: "0.177.4" } } },
      { method: "notifications/initialized" },
      { id: 2, method: "resources/read", params: { uri: URI, _meta: { "com.openai/codex-statusline-state": { thread: { name: "Fix the login", workspace: { cwd: "/home/me/acme" } } } } } },
    ].map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n").join("");
    const r = u.run({ input }, "statusline", "--mcp");
    assert.equal(r.code, 0, r.out);
    const answer = r.out.trim().split("\n").map((l) => JSON.parse(l)).find((m) => m.id === 2);
    assert.deepEqual(answer.result.contents.map((c) => [c.uri, c.mimeType]), [[URI, "application/json"]]);
    return JSON.parse(answer.result.contents[0].text);
  };
  const month = server.now().toLocaleString("en", { month: "short" });
  assert.equal(read(), `Today 2 h · $200.00 │ ${month} 2 h · $200.00 unbilled`);

  // Work added on the account (the app, another computer): shown once the figures are 5 minutes old.
  await ok(api("POST", "/v1/entries", { client: "acme", date: day, hours: 1, description: "Call" }));
  assert.equal(read(), `Today 2 h · $200.00 │ ${month} 2 h · $200.00 unbilled`, "fresh figures aren't asked for again");
  const age = (...files) => { const old = new Date(Date.now() - 6 * 60_000); for (const f of files) utimesSync(join(u.env.WORKSTUB_HOME, f), old, old); };
  age("statusline.day");
  read(); // answers at once with what it has, and asks the account
  assert.equal(read(), `Today 3 h · $300.00 │ ${month} 3 h · $300.00 unbilled`);

  // Hide amounts, in the account's settings.
  await ok(api("PATCH", "/v1/settings", { hideAmounts: true }));
  age("statusline.day", "statusline.refresh");
  read();
  assert.equal(read(), `Today 3 h · •••• │ ${month} 3 h · •••• unbilled`);
});
