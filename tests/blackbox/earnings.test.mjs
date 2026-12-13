// workstub earnings, /v1/earnings and the MCP tool: today's and this billing cycle's work, as a
// user sees them, offline on this computer and on the account.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { signIn, startPlan, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const HOUR = 3600e3;
const json = (r) => { assert.equal(r.code, 0, r.out); return JSON.parse(r.out); };
const today = () => new Date().toLocaleDateString("en-CA");

// Two hours today for Alderbrook (CAD 100/h), one for Birch (USD 80/h, weekly invoices), and 45
// minutes nobody chose a client for yet.
function freelancer(u) {
  const now = Date.now();
  const start = Math.max(new Date().setHours(0, 5, 0, 0), now - 5 * HOUR);
  u.record({ id: "a1", cwd: u.work("alder"), start, minutes: 120, files: ["a.ts"] });
  u.record({ id: "b1", cwd: u.work("birch"), start: start + 130 * 60e3, minutes: 60, files: ["b.ts"] });
  u.record({ id: "u1", cwd: u.work("other"), start: start + 200 * 60e3, minutes: 45, files: ["c.ts"] });
  assert.equal(u.ws("client", "add", "Alderbrook", "--rate", "100").code, 0);
  assert.equal(u.ws("client", "add", "Birch", "--rate", "80", "--currency", "USD", "--invoice", "week").code, 0);
  assert.equal(u.ws("assign", "claude-code-a1", "Alderbrook").code, 0);
  assert.equal(u.ws("assign", "claude-code-b1", "Birch").code, 0);
}

test("offline, without an account: per client and currency, recorded vs billable vs unbilled; edits and work added by hand show at once", () => {
  const u = user(); // no server: the API points at a closed port
  freelancer(u);
  let e = json(u.ws("earnings", "--json"));
  const a = () => e.clients.find((c) => c.client === "Alderbrook"), b = () => e.clients.find((c) => c.client === "Birch");
  assert.equal(e.today, today());
  assert.deepEqual([a().currency, a().today.billable, a().today.amount], ["CAD", 2, 200]);
  assert.deepEqual([b().currency, b().cycle.kind, b().today.amount], ["USD", "week", 80]);
  assert.equal(a().cycle.kind, "month");
  assert.deepEqual(a().cycle.unbilled, { hours: 2, amount: 200 });
  assert.deepEqual(e.totals.map((t) => [t.currency, t.today.amount]), [["CAD", 200], ["USD", 80]], "never summed across currencies");
  assert.equal(e.unassigned.today, 0.75);

  const text = u.ws("earnings");
  assert.equal(text.code, 0, text.out);
  assert.match(text.out, /Alderbrook · \$100\.00\/h/);
  assert.match(text.out, /Today\s+2\.00 h recorded · 2\.00 h billable · \$200\.00/);
  assert.match(text.out, /Birch · US\$80\.00\/h/);
  assert.match(text.out, /Week of /);
  assert.match(text.out, /All clients: today \$200\.00 \+ US\$80\.00/);
  assert.match(text.out, /Unassigned today: 0\.75 h/);

  // Computed on read: a change to billed hours, work added by hand, a session not billed.
  assert.equal(u.ws("edit", "claude-code-a1", "--hours", "1.5").code, 0);
  assert.equal(u.ws("add", "--client", "Alderbrook", "--hours", "1", "--description", "Call").code, 0);
  assert.equal(u.ws("edit", "claude-code-b1", "--not-billable").code, 0);
  e = json(u.ws("earnings", "--json"));
  assert.deepEqual([a().today.recorded, a().today.billable, a().today.amount], [2, 2.5, 250]);
  assert.deepEqual([b().today.recorded, b().today.billable, b().today.amount], [1, 0, 0]);
  assert.match(u.ws("earnings", "--client", "Birch").out, /^Birch/);
  assert.doesNotMatch(u.ws("earnings", "--client", "Birch").out, /Alderbrook/);
  assert.equal(u.ws("earnings", "--client", "Nobody").code, 1);
});

test("hidden amounts: the setting or WORKSTUB_HIDE_AMOUNTS=1 replace money with ••••; JSON has nulls then", () => {
  const u = user();
  freelancer(u);
  const hidden = u.run({ env: { WORKSTUB_HIDE_AMOUNTS: "1" } }, "earnings");
  assert.match(hidden.out, /Today\s+2\.00 h recorded · 2\.00 h billable · ••••/);
  assert.doesNotMatch(hidden.out, /\$\d/);
  assert.match(u.ws("setup", "--hide-amounts", "on").out, /amounts hidden/);
  const e = json(u.ws("earnings", "--json"));
  assert.equal(e.hidden, true);
  assert.equal(e.clients[0].today.amount, null);
  assert.equal(e.clients[0].today.billable, 2, "hours stay");
  assert.doesNotMatch(u.ws("earnings").out, /\$\d/);
  assert.match(u.ws("setup", "--hide-amounts", "off").out, /^(?!.*amounts hidden)/);
  assert.match(u.ws("earnings").out, /\$200\.00/);
  assert.equal(u.ws("setup", "--hide-amounts", "maybe").code, 1);
});

test("fast enough for a status line", () => {
  const u = user();
  freelancer(u);
  u.ws("earnings"); // warm the disk cache
  const t = Date.now();
  for (let i = 0; i < 5; i++) assert.equal(u.ws("earnings").code, 0);
  const each = (Date.now() - t) / 5;
  assert.ok(each < 400, `${each} ms each`); // about 60 ms on a laptop; generous for CI
});

test("on the account: /v1/earnings for a free account; invoices made with Professional count as invoiced, here and offline", async () => {
  const u = user(server);
  freelancer(u);
  u.ws("setup", "--name", "Maya Lindqvist");
  await signIn(server, u, "earn@example.com");
  assert.equal(u.ws("sync").code, 0);
  const { session } = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8"));
  const r = await server.api("GET", "/v1/earnings", null, session);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.clients.map((c) => [c.client, c.today.amount]), [["Alderbrook", 200], ["Birch", 80]]);
  assert.equal((await server.api("GET", "/v1/earnings?client=Birch", null, session)).body.clients.length, 1);

  await startPlan(server, u);
  const made = u.ws("make", "Alderbrook", "invoice");
  assert.equal(made.code, 0, made.out);
  const on = (await server.api("GET", "/v1/earnings?client=Alderbrook", null, session)).body.clients[0].cycle;
  assert.deepEqual([on.invoiced.count, on.invoiced.amount, on.unbilled.hours], [1, 200, 0]);
  // This computer knows too, from the sync after making, without asking the server again.
  const here = json(u.run({ env: { WORKSTUB_API: "http://127.0.0.1:9" } }, "earnings", "--json", "--client", "Alderbrook")).clients[0].cycle;
  assert.deepEqual([here.invoiced.count, here.invoiced.amount, here.unbilled.hours], [1, 200, 0]);
  assert.match(u.ws("earnings").out, /1 invoice \(\$200\.00\)/);
});
