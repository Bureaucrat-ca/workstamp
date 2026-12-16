// Who a computer's work is for, answered once (workstub assign --computer): every session it
// records or imports follows, unless the session has its own choice or its folder a rule the
// user made. Synced as account settings, so the account and the other computers see it.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { accountApi, signIn, startServer, user } from "./harness.mjs";
import { age, claudeSession } from "./transcripts.mjs";

const MIN = 60e3;
let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const ok = (r) => { assert.equal(r.code, 0, r.out); return r.out; };
// What a session start says besides its last line, which always asks for task lines; null: nothing.
const TASK_LINE = /\n?On each new task for the user, first run: .* task "<what, for the client>" \(scope changed: task --update "<line>"\)\.$/;
const start = (u, id, cwd) => { const out = u.hook("claude-code", { session_id: id, cwd, hook_event_name: "SessionStart", source: "startup" }).stdout; const t = JSON.parse(out).hookSpecificOutput.additionalContext; assert.match(t, TASK_LINE); return t.replace(TASK_LINE, "") || null; };
const entries = async (u) => (await accountApi(server, u)("GET", `/v1/entries?from=2026-01-01&to=${server.now().toISOString().slice(0, 10)}`)).body.entries;
const byId = async (u) => Object.fromEntries((await entries(u)).map((e) => [e.session.replace(/^claude-code-/, ""), [e.client, e.clientHow]]));

test("setup with one client: imported sessions, past and new, are that client's, with no question", async () => {
  const u = user(server);
  ok((await signIn(server, u, "one@example.com")));
  const t = server.now().getTime() - 5 * 3600e3;
  const s = (id, cwd, m) => claudeSession(u, { id, cwd, steps: [{ at: t + m * MIN, prompt: "x" }, { at: t + (m + 20) * MIN, tool: "Edit", input: { file_path: cwd + "/a.ts" } }, { at: t + (m + 21) * MIN, reply: true }] });
  s("p-1", "/w/one", 0); s("p-2", "/w/two", 30);
  age(u.env.CLAUDE_CONFIG_DIR);
  // Setup's order: the computer first, then import.
  assert.match(start(u, "now", u.work("x")), /Who is this computer's work for\?/);
  assert.match(ok(u.ws("assign", "--computer", "Northwind")), /Added client Northwind[\s\S]*This computer: Northwind/);
  const imported = ok(u.ws("import"));
  assert.match(imported, /Imported 2 sessions/);
  assert.doesNotMatch(imported, /aren't assigned/);
  assert.equal(JSON.parse(ok(u.ws("status", "--json"))).recording.unassigned, 0);
  // A new session: nothing asked, and it is Northwind's.
  assert.equal(start(u, "later", u.work("y")), null);
  u.record({ id: "rec-1", cwd: u.work("y"), start: server.now().getTime() - 60 * MIN, minutes: 20, files: ["b.ts"] });
  ok(u.ws("sync"));
  const who = await byId(u);
  for (const id of ["p-1", "p-2", "rec-1"]) assert.deepEqual(who[id], ["Northwind", "computer"], id);
  // The account knows this computer's answer.
  const { computers } = (await accountApi(server, u)("GET", "/v1/computers")).body;
  assert.deepEqual(computers.map((c) => c.client), ["Northwind"]);
});

test("several: each session asks for itself; changing the answer moves only sessions without their own choice", async () => {
  const u = user(server);
  await signIn(server, u, "several@example.com");
  ok(u.ws("assign", "--computer", "several"));
  const ask = start(u, "s-1", u.work("a"));
  assert.match(ask, /which client this session is for/);
  assert.doesNotMatch(ask, /computer|folder/i);
  u.record({ id: "pinned", cwd: u.work("a"), start: server.now().getTime() - 90 * MIN, minutes: 20 });
  u.record({ id: "free", cwd: u.work("a"), start: server.now().getTime() - 60 * MIN, minutes: 20 });
  ok(u.ws("assign", "claude-code-pinned", "Acme"));
  ok(u.ws("sync"));
  assert.deepEqual((await byId(u)).free, [null, null], "several: asked, not guessed from the folder");
  ok(u.ws("assign", "--computer", "Beta"));
  ok(u.ws("sync"));
  let who = await byId(u);
  assert.deepEqual([who.pinned, who.free], [["Acme", "you"], ["Beta", "computer"]]);
  // From the account (the app, the MCP server): the same answer, changed there.
  const id = (await entries(u)).find((e) => e.session.endsWith("free")).device;
  assert.equal((await accountApi(server, u)("PUT", `/v1/computers/${id}`, { client: false })).status, 200);
  who = await byId(u);
  assert.deepEqual([who.pinned, who.free], [["Acme", "you"], [false, "computer"]]);
  ok(u.ws("sync"));
  assert.match(ok(u.ws("assign", "--computer")), /This computer: not client work/, "the computer takes the account's answer");
  assert.equal(start(u, "s-2", u.work("b")), null);
});

test("two computers on one account, different answers; a folder rule overrides only its folder", async () => {
  const mac = user(server), pc = user(server);
  await signIn(server, mac, "two@example.com");
  await signIn(server, pc, "two@example.com");
  ok(mac.ws("assign", "--computer", "Northwind"));
  ok(mac.ws("sync"));
  ok(pc.ws("sync"));
  ok(pc.ws("assign", "--computer", "none"));
  const now = server.now().getTime();
  mac.record({ id: "m-1", cwd: mac.work("app"), start: now - 120 * MIN, minutes: 20 });
  mac.record({ id: "m-2", cwd: mac.work("side"), start: now - 90 * MIN, minutes: 20 });
  pc.record({ id: "p-1", cwd: pc.work("games"), start: now - 60 * MIN, minutes: 20 });
  ok(mac.run({ env: { WORKSTUB_CWD: mac.work("side") } }, "assign", "--folder", "Acme", "--cwd", mac.work("side")));
  ok(pc.ws("sync")); ok(mac.ws("sync")); ok(pc.ws("sync"));
  const who = await byId(mac);
  assert.deepEqual(who["m-1"], ["Northwind", "computer"]);
  assert.deepEqual(who["m-2"], ["Acme", "auto"], "the folder's rule");
  assert.deepEqual(who["p-1"], [false, "computer"], "the other computer's own answer");
  assert.match(ok(pc.ws("assign", "--computer")), /not client work/);
  assert.match(ok(mac.ws("assign", "--computer")), /Northwind/);
  assert.equal((await accountApi(server, mac)("GET", "/v1/computers")).body.computers.length, 2);
});
