// The free recorder, with no account and no network (the API points at a closed port).
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { user } from "./harness.mjs";

const allRecords = (u) => {
  const recs = join(u.env.WORKSTUB_HOME, "records");
  return readdirSync(recs).flatMap((m) => readdirSync(join(recs, m)).map((f) => readFileSync(join(recs, m, f), "utf8"))).join("\n");
};

test("records what was done, never what was said or secret", () => {
  const u = user();
  const cwd = u.work("client-x");
  const secret = "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc";
  u.hook("claude-code", { session_id: "a", cwd, hook_event_name: "SessionStart" });
  u.hook("claude-code", { session_id: "a", cwd, hook_event_name: "UserPromptSubmit", prompt: "my password is hunter2, deploy with " + secret });
  u.hook("claude-code", { session_id: "a", cwd, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: `STRIPE_KEY=${secret} curl -H "Authorization: Bearer abc.def.ghi" https://api.example.com && cat <<EOF > notes.txt\nconfidential plan\nEOF` }, tool_response: { stdout: "customer list..." } });
  u.hook("claude-code", { session_id: "a", cwd, hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: join(cwd, "src/billing.ts"), content: "const key = '" + secret + "'" } });
  u.hook("claude-code", { session_id: "a", cwd, hook_event_name: "SessionEnd" });
  const all = allRecords(u);
  for (const leak of ["hunter2", secret, "abc.def.ghi", "confidential plan", "customer list", "const key"]) assert.ok(!all.includes(leak), "leaked: " + leak);
  assert.match(all, /src\/billing\.ts/);
  assert.match(all, /notes\.txt/);
  assert.match(all, /curl/);
});

test("the hook never breaks the agent: bad input, unwritable home, unknown events", () => {
  const u = user();
  for (const input of ["", "not json", "{}", JSON.stringify({ hook_event_name: "Whatever" })]) {
    const r = spawn(u, input);
    assert.equal(r.status, 0); assert.equal(r.stdout, ""); assert.equal(r.stderr, "");
  }
  const notADir = join(u.dir, "file"); writeFileSync(notADir, "x");
  const r = spawn({ ...u, env: { ...u.env, WORKSTUB_HOME: join(notADir, "home") } }, JSON.stringify({ session_id: "x", cwd: "/", hook_event_name: "SessionStart" }));
  assert.equal(r.status, 0); assert.equal(r.stdout, "");
});

import { spawnSync } from "node:child_process";
const spawn = (u, input) => spawnSync("sh", [new URL("../../hooks/record.sh", import.meta.url).pathname, "claude-code"], { input, env: u.env, encoding: "utf8" });

test("recording works offline without an account; status catches edits, deletions and reorders", () => {
  const u = user();
  const dir = u.work("acme/site");
  const start = Date.now() - 3 * 3600e3;
  u.record({ id: "r1", cwd: dir, start, minutes: 60, files: ["index.html"] });
  u.record({ id: "r2", cwd: dir, start: start + 70 * 60e3, minutes: 45, files: ["style.css"] });
  const status = () => JSON.parse(u.ws("status", "--json").out);
  assert.deepEqual([status().recording.sessions, status().recording.intact, status().recording.broken], [2, 2, 0]);
  assert.equal(status().account, null);
  assert.match(u.ws("status").out, /Records: all 2 intact/);

  const recs = join(u.env.WORKSTUB_HOME, "records");
  const file = readdirSync(recs).flatMap((m) => readdirSync(join(recs, m)).map((f) => join(recs, m, f))).find((f) => f.endsWith("-r2.jsonl"));
  const lines = readFileSync(file, "utf8").trim().split("\n");
  for (const broken of [lines.slice(0, 2).concat(lines.slice(3)), [lines[0], lines[2], lines[1], ...lines.slice(3)], lines.map((l) => l.replace("style.css", "x.css"))]) {
    writeFileSync(file, broken.join("\n") + "\n");
    assert.equal(status().recording.broken, 1);
    assert.match(u.ws("status").out, /1 of 2 fail their check/);
  }
});

test("without an account or a connection, the helper explains itself instead of crashing", () => {
  const u = user();
  const dir = u.work("acme");
  u.record({ id: "p1", cwd: dir, start: Date.now() - 2 * 3600e3, minutes: 30, files: ["a.ts"] });
  assert.match(u.ws("assign", "latest", "acme").out, /Added client acme/);
  const noStack = (r) => assert.doesNotMatch(r.out, /at .*\.mjs:\d+/);

  const r = u.ws("login", "--no-browser");
  assert.equal(r.code, 1);
  assert.match(r.out, /Couldn't reach/);
  noStack(r);
  for (const args of [["sync"], ["key", "--new", "--yes"]]) {
    const out = u.ws(...args);
    assert.equal(out.code, 1, args.join(" "));
    assert.match(out.out, /Sign in first/);
    noStack(out);
  }
  assert.equal(u.ws("sync", "--quiet").code, 1);
  assert.match(u.ws("statusline").out, /sign in to see your hours/);

  // No record key until the first sync; the command says how to get one.
  const key = u.ws("key");
  assert.equal(key.code, 0);
  assert.match(key.out, /No record key yet/);
  assert.match(key.out, /workstub sync/);
  assert.match(key.out, /key --use/);
  const short = u.ws("key", "--use", "ABCD-EFGH");
  assert.equal(short.code, 1);
  assert.match(short.out, /recovery code isn't complete/);
  noStack(short);
  assert.match(u.ws("key").out, /No record key yet/, "a bad code isn't saved");

  assert.equal(u.ws("nonsense").code, 1);
  assert.equal(u.ws("make", "acme", "invoice").code, 1, "documents are made on the account");
  assert.match(u.ws("help").out, /workstub login/);
});
