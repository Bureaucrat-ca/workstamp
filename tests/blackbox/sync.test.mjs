// Syncing races: an older copy of a session sent late (another computer with part of it, or a
// sync that read it before another sent more) never replaces the account's newer copy, and two
// syncs on one computer never run at once.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, signIn, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const ROOT = new URL("../../", import.meta.url).pathname;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const blobs = async (q = "") => (await server.fake("/fake/blobs" + q)).json();
const recordOf = (u, id) => { const dir = join(u.env.WORKSTUB_HOME, "records"); for (const m of readdirSync(dir)) { const p = join(dir, m, `claude-code-${id}.jsonl`); if (existsSync(p)) return p; } };

test("a partial copy of a session sent after the full one changes nothing on the account, and isn't an error", async () => {
  const email = "race@example.com", key = `records/${sha(email)}/claude-code-s1`;
  const desk = user(server), laptop = user(server);
  const cwd = desk.work("acme");
  desk.session("claude-code", "s1", cwd, ["a.ts", "b.ts", "c.ts", "d.ts"]);
  // The laptop holds the start of the same session (its first three events), as a sync that read
  // the record early would have.
  const full = recordOf(desk, "s1");
  const part = join(laptop.env.WORKSTUB_HOME, relative(desk.env.WORKSTUB_HOME, full));
  mkdirSync(dirname(part), { recursive: true });
  writeFileSync(part, readFileSync(full, "utf8").split("\n").slice(0, 3).join("\n") + "\n");

  assert.match((await signIn(server, desk, email)).out, /Sent 1 session/);
  const kept = (await blobs()).find((b) => b.key === key);
  const head = JSON.parse(Buffer.from((await blobs("?heads")).find((b) => b.key.endsWith("/heads/claude-code-s1")).data, "base64"));
  assert.equal(head.count, 8);

  await signIn(server, laptop, email);
  const code = /([0-9A-Z]{4}(?:-[0-9A-Z]{4}){12})/.exec(readFileSync(desk.codeFile, "utf8"))[1];
  laptop.ws("key", "--use", code);
  const late = laptop.ws("sync");
  assert.equal(late.code, 0, late.out);
  assert.match(late.out, /up to date/, late.out);
  assert.equal((await blobs()).find((b) => b.key === key).data, kept.data, "the full record stays");
  assert.match(laptop.ws("sync").out, /up to date/, "not sent again");
  assert.match(laptop.ws("status").out, /up to date/);

  // More events on the desk still go.
  desk.hook("claude-code", { session_id: "s1", cwd, hook_event_name: "UserPromptSubmit", prompt: "more" });
  assert.match(desk.ws("sync").out, /Sent 1 session/);
  assert.notEqual((await blobs()).find((b) => b.key === key).data, kept.data);
});

test("two syncs at once on one computer run one after the other; a lock left by a dead sync doesn't block", async () => {
  const u = user(server);
  u.session("claude-code", "t1", u.work("w"), ["a.ts"]);
  await signIn(server, u, "lock@example.com");
  // Recorded while signed out here, so the hooks' own background syncs stay out of it.
  const acct = join(u.env.WORKSTUB_HOME, "account.json");
  renameSync(acct, acct + ".off");
  for (let i = 0; i < 3; i++) u.session("claude-code", `t${i + 2}`, u.work("w"), ["b.ts"]);
  renameSync(acct + ".off", acct);
  const run = () => new Promise((ok) => { const p = spawn(join(ROOT, "bin/workstub"), ["sync"], { cwd: u.dir, env: u.env }); let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d)); p.on("exit", (code) => ok({ code, out })); });
  const both = await Promise.all([run(), run()]);
  for (const r of both) assert.equal(r.code, 0, r.out);
  const sent = both.map((r) => Number(/Sent (\d+)/.exec(r.out)?.[1] || 0));
  assert.equal(sent[0] + sent[1], 3, "each session sent once: " + both.map((r) => r.out).join(" | "));
  const lock = join(u.env.WORKSTUB_HOME, "sync.lock");
  assert.equal(existsSync(lock), false);

  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  writeFileSync(lock, JSON.stringify({ pid: dead, host: hostname(), token: "old" }));
  renameSync(acct, acct + ".off");
  u.session("claude-code", "t9", u.work("w"), ["c.ts"]);
  renameSync(acct + ".off", acct);
  const r = u.ws("sync");
  assert.match(r.out, /Sent 1 session/, r.out);
  assert.equal(existsSync(lock), false);
  assert.equal((await accountApi(server, u)("GET", "/v1/settings")).status, 200);
});
