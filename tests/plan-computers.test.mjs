// The app's home hides "Connect a computer" once one is: /api/plan says how many are connected,
// with or without Professional.
import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, make } from "./server.mjs";

const EMAIL = "maya@example.com";

test("/api/plan counts the account's computers, without a plan", async () => {
  const t = make();
  const s = await t.session(EMAIL);
  assert.equal((await t.call("GET", "/api/plan", null, s)).body.computers, 0);
  const dev = await connect(t, { email: EMAIL, scope: "device", redirect: "http://127.0.0.1:5555/callback" });
  const ds = (await t.call("POST", "/api/login/oauth", null, dev.access_token)).body.session;
  const down = (await t.call("GET", "/api/sync/config", null, ds)).body;
  const r = await t.call("POST", "/api/sync/config", { config: { ...down.config, updated: new Date().toISOString() }, device: { id: "dev-00000001", public: "A".repeat(43) }, keyfp: "0123456789abcdef" }, ds);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = (await t.call("GET", "/api/plan", null, s)).body;
  assert.equal(p.plan, null);
  assert.equal(p.computers, 1);
});
