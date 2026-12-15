// Each computer keeps only its own clients' data (decided 2026-12-14; lib/scope.mjs): a work
// laptop must not hold another client's sessions, hours, invoices or name. The account keeps
// everything, and no computer's filtered copy removes or changes what it doesn't hold.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, signIn, startServer, user } from "./harness.mjs";

const MIN = 60e3;
let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const ok = (r) => { assert.equal(r.code, 0, r.out); return r.out; };
const okApi = async (p) => { const r = await p; assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
// Every file in the Workstub folder whose text names `word`.
const naming = (u, word) => {
  const out = [];
  const walk = (dir) => { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p); else if (readFileSync(p, "utf8").includes(word)) out.push(p.slice(u.env.WORKSTUB_HOME.length + 1)); } };
  walk(u.env.WORKSTUB_HOME);
  return out;
};
const json = (u, name) => JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, name), "utf8"));

// Two computers on one account: A works for Alder, B for Birch. Each client has a rate, work
// added by hand and a change to a recorded entry, made on the account (the app, MCP).
async function twoComputers(email) {
  const a = user(server), b = user(server);
  await signIn(server, a, email);
  await signIn(server, b, email);
  // Today as the recorder dates work: the local day, not UTC's (after 19:00 in Toronto, UTC is
  // already tomorrow). The work is two hours before now: in the first hours of a day, the clock
  // moves to 03:00 first, so it never crosses midnight.
  if (server.now().getHours() < 3) await server.advance((3 - server.now().getHours()) * 60 * MIN);
  const d = server.now(), now = d.getTime(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  ok(a.ws("assign", "--computer", "Alder"));
  ok(b.ws("assign", "--computer", "Birch"));
  a.record({ id: "a-1", cwd: a.work("site"), start: now - 120 * MIN, minutes: 30, files: ["a.ts"] });
  b.record({ id: "b-1", cwd: b.work("game"), start: now - 90 * MIN, minutes: 30, files: ["b.ts"] });
  ok(a.ws("sync")); ok(b.ws("sync"));
  const api = accountApi(server, a);
  await okApi(api("PUT", "/v1/clients/Alder", { rate: 100 }));
  await okApi(api("PUT", "/v1/clients/Birch", { rate: 200, email: "billing@birch.test" }));
  await okApi(api("POST", "/v1/entries", { client: "Alder", date: today, hours: 1, description: "Alder call" }));
  await okApi(api("POST", "/v1/entries", { client: "Birch", date: today, hours: 2, description: "Birch call" }));
  await okApi(api("PATCH", `/v1/entries/${encodeURIComponent(`claude-code-b-1|${today}`)}`, { description: "Birch level editor" }));
  ok(a.ws("sync")); ok(b.ws("sync"));
  return { a, b, api, today };
}

// What the account holds of Birch: the client, its work added by hand, its change, its choice.
async function birchOnAccount(api, today) {
  const clients = (await okApi(api("GET", "/v1/clients"))).clients;
  assert.deepEqual(clients.map((c) => c.name).sort(), ["Alder", "Birch"]);
  const birch = clients.find((c) => c.name === "Birch");
  assert.equal(birch.rate, 200);
  assert.equal(birch.email, "billing@birch.test");
  const entries = (await okApi(api("GET", `/v1/entries?from=${today}&to=${today}&client=Birch`))).entries;
  for (const d of ["Birch call", "Birch level editor"]) assert.ok(entries.some((e) => e.description === d), d);
  assert.ok(entries.find((e) => e.session === "claude-code-b-1").edited.includes("description"));
  assert.deepEqual((await okApi(api("GET", "/v1/computers"))).computers.map((c) => c.client).sort(), ["Alder", "Birch"]);
}

test("two computers, one client each: each keeps only its own; the account keeps both; an edit on A removes nothing of Birch's", async () => {
  const { a, b, api, today } = await twoComputers("scope@example.com");
  assert.deepEqual(naming(a, "Birch"), [], "nothing of Birch's on A");
  assert.deepEqual(naming(b, "Alder"), [], "nothing of Alder's on B");
  assert.deepEqual(Object.keys(json(a, "clients.json")), ["Alder"]);
  assert.equal(json(a, "clients.json").Alder.rate, 100);
  assert.deepEqual(Object.values(json(a, "manual.json")).map((m) => m.client), ["Alder"]);
  assert.deepEqual(Object.keys(json(b, "adjustments.json")), [`claude-code-b-1|${today}`]);
  assert.deepEqual(Object.keys(json(a, "adjustments.json")), []);
  assert.match(readFileSync(join(a.env.WORKSTUB_HOME, "statusline-clients.tsv"), "utf8"), /^Alder\t/m);
  assert.match(ok(a.ws("statusline")), /Today 1\.5 h/, "A's line: Alder's hours only (0.5 recorded + 1 by hand)");
  await birchOnAccount(api, today);

  // A changes something here (a choice: its settings are now newer than the account's) and syncs.
  ok(a.ws("assign", "claude-code-a-1", "--none"));
  ok(a.ws("assign", "claude-code-a-1", "Alder"));
  ok(a.ws("sync"));
  await birchOnAccount(api, today);
  // A change on the account to a client A doesn't hold, then A again with a newer change of its own.
  await okApi(api("PUT", "/v1/clients/Birch", { rate: 250 }));
  ok(a.ws("assign", "claude-code-a-1", "--none"));
  ok(a.ws("sync"));
  assert.equal((await okApi(api("GET", "/v1/clients/Birch"))).rate, 250, "A's newer copy didn't put Birch back");
  ok(b.ws("sync"));
  assert.equal(json(b, "clients.json").Birch.rate, 250);
  assert.deepEqual(naming(a, "Birch"), []);
});

test("a computer that held every client (before this version) drops the others at its next sync; the account keeps them", async () => {
  const { a, api, today } = await twoComputers("before@example.com");
  // As an older version left it: every client, Birch's work, invoice and deliveries, its status line row.
  const home = a.env.WORKSTUB_HOME;
  const all = (await okApi(api("GET", "/v1/clients"))).clients;
  writeFileSync(join(home, "clients.json"), JSON.stringify(Object.fromEntries(all.map(({ name, ...c }) => [name, c]))));
  writeFileSync(join(home, "documents.json"), JSON.stringify([{ id: "d1", client: "Birch", from: today, to: today, number: "INV-1", entries: [] }]));
  writeFileSync(join(home, "deliveries.json"), JSON.stringify({ Birch: { invoice: { periods: [] } } }));
  writeFileSync(join(home, "statusline-clients.tsv"), "Birch\tBirch · Today 1 h\tBirch · Today 1 h\tBirch · Today 0 h\tBirch · Today 0 h\n");
  const state = json(a, "sync.json");
  delete state.held;
  writeFileSync(join(home, "sync.json"), JSON.stringify(state));
  ok(a.ws("sync"));
  assert.deepEqual(naming(a, "Birch"), []);
  await birchOnAccount(api, today);
});

test("a session assigned to a client the account has but this computer doesn't hold: the account's client, nothing added or replaced", async () => {
  const { a, api, today } = await twoComputers("join@example.com");
  a.record({ id: "a-2", cwd: a.work("site"), start: server.now().getTime() - 60 * MIN, minutes: 20, files: ["c.ts"] });
  // Its name, as the user said it: the account's client, read live (this computer doesn't keep its name).
  const out = ok(a.ws("assign", "claude-code-a-2", "birch"));
  assert.doesNotMatch(out, /Added client/);
  assert.match(out, /Birch/);
  ok(a.ws("sync"));
  await birchOnAccount(api, today);
  // Now A works for Birch too: it holds Birch, as the account has it.
  assert.deepEqual(Object.keys(json(a, "clients.json")).sort(), ["Alder", "Birch"]);
  assert.equal(json(a, "clients.json").Birch.rate, 200);
});

test("with no sessions and no answer, a computer keeps no clients", async () => {
  const { api } = await twoComputers("empty@example.com");
  await okApi(api("PATCH", "/v1/settings", { name: "Lena Ortiz" }));
  const c = user(server);
  await signIn(server, c, "empty@example.com");
  ok(c.ws("sync"));
  assert.equal((await okApi(api("GET", "/v1/settings"))).name, "Lena Ortiz", "a computer joining takes the account's settings, never sends its empty ones over them");
  assert.deepEqual(json(c, "clients.json"), {});
  assert.deepEqual(naming(c, "Alder").concat(naming(c, "Birch")), []);
  assert.equal((await okApi(api("GET", "/v1/clients"))).clients.length, 2);
});
