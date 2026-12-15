// Business details and clients are edited on the account (the app, the MCP server); a computer only
// holds a copy. A computer whose settings count as newer (it just ran assign) must not send its
// old copy back over what was set on the account since.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accountApi, signIn, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

test("a business name and a client's rate set in the app survive a computer's sync after assign", async () => {
  const u = user(server);
  await signIn(server, u, "keepname@example.com");
  const api = accountApi(server, u);
  u.record({ id: "s1", cwd: u.work("acme"), start: server.now().getTime() - 60 * 60e3, minutes: 30 });
  assert.equal(u.ws("assign", "--computer", "Acme").code, 0);
  assert.equal(u.ws("sync").code, 0);
  // Set in the app after the computer's last sync.
  assert.equal((await api("PATCH", "/v1/settings", { name: "Primeau Consulting", address: { street: "1 Main St", city: "Ottawa", region: "ON", postal: "K1A 0A1" } })).status, 200);
  assert.equal((await api("PUT", "/v1/clients/Acme", { rate: 150 })).status, 200);
  // Cleared on the account: stays cleared.
  assert.equal((await api("PATCH", "/v1/settings", { phone: "555-0100" })).status, 200);
  assert.equal(u.ws("sync").code, 0);
  assert.equal((await api("PATCH", "/v1/settings", { phone: null })).status, 200);
  // On the computer: a choice, which makes its settings newer, then its sync.
  assert.equal(u.ws("assign", "claude-code-s1", "Acme").code, 0);
  assert.equal(u.ws("sync").code, 0);
  const s = (await api("GET", "/v1/settings")).body;
  assert.equal(s.name, "Primeau Consulting");
  assert.deepEqual(s.address, { street: "1 Main St", city: "Ottawa", region: "ON", postal: "K1A 0A1", country: "CA" });
  assert.ok(!s.phone, "a field cleared on the account doesn't come back");
  const acme = (await api("GET", "/v1/clients/Acme")).body;
  assert.equal(acme.rate, 150);
  // And the computer takes them on its next sync.
  assert.equal(u.ws("sync").code, 0);
  assert.equal((await api("GET", "/v1/settings")).body.name, "Primeau Consulting");
});
