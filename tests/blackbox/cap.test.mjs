// A client's max hours per cycle (lib/book.mjs: capHours): the Work log bills up to it and marks
// the hours past it; the status line shows the cycle's hours out of it.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page, sessionOf, signIn, startPlan, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

test("work past a client's max hours: billed up to it, the rest marked over the limit", async () => {
  const u = user(server);
  const cwd = u.work("spot");
  const d = new Date(server.now()); d.setDate(1); d.setHours(10, 0, 0, 0);
  u.record({ id: "first", cwd, start: d.getTime(), minutes: 60 });
  u.record({ id: "second", cwd, start: d.getTime() + 86400e3, minutes: 60 });
  assert.equal(u.ws("assign", "--computer", "Spot").code, 0);
  await signIn(server, u, "cap@example.com");
  await startPlan(server, u);
  const api = accountApi(server, u);
  assert.equal((await api("PUT", "/v1/clients/Spot", { rate: 100, maxHours: 1.5 })).status, 200);
  assert.equal(u.ws("sync").code, 0);
  const p = await page();
  try {
    await p.goto(server.url + "/account");
    await p.evaluate((s) => localStorage.setItem("ws-session", s), sessionOf(u));
    await p.goto(server.url + "/app#work/list");
    await p.getByText("0.50 h over the limit").waitFor();
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); }
  assert.match(u.ws("statusline").out, /1\.5\/1\.5 h/);
});
