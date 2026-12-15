// A call to the account that gets no answer ends with an error instead of waiting forever (a
// hung background sync would hold sync's lock and stop every later one).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { AccountError, call } from "../lib/account.mjs";

test("a call that gets no answer gives up and says so", async () => {
  const held = [];
  const server = createServer((req) => held.push(req)); // reads the request, never answers
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  process.env.WORKSTUB_API = `http://127.0.0.1:${server.address().port}`;
  process.env.WORKSTUB_CALL_TIMEOUT_MS = "300";
  const t0 = Date.now();
  await assert.rejects(call("GET", "/v1/earnings"), (e) => e instanceof AccountError && /no answer in 0 s|no answer/.test(e.message));
  assert.ok(Date.now() - t0 < 5000);
  server.closeAllConnections(); server.close();
});
