// The free recorder, with no account and no network (the API points at a closed port).
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { user } from "./harness.mjs";

const allRecords = (u) => {
  const recs = join(u.env.WORKSTAMP_HOME, "records");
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
  const r = spawn({ ...u, env: { ...u.env, WORKSTAMP_HOME: join(notADir, "home") } }, JSON.stringify({ session_id: "x", cwd: "/", hook_event_name: "SessionStart" }));
  assert.equal(r.status, 0); assert.equal(r.stdout, "");
});

import { spawnSync } from "node:child_process";
const spawn = (u, input) => spawnSync("sh", [new URL("../../hooks/record.sh", import.meta.url).pathname, "claude-code"], { input, env: u.env, encoding: "utf8" });

test("make and verify work offline; edits, deletions and reorders are caught", () => {
  const u = user();
  const dir = u.work("acme/site");
  const start = Date.now() - 3 * 3600e3;
  u.record({ id: "r1", cwd: dir, start, minutes: 60, files: ["index.html"] });
  u.record({ id: "r2", cwd: dir, start: start + 70 * 60e3, minutes: 45, files: ["style.css"] });
  assert.match(u.ws("client", "add", "acme", "--rate", "90").out, /90\/h/);
  assert.match(u.ws("assign", "claude-code-r1", "acme").out, /: acme$/m); // r2, in the same folder, follows
  // The period of the work, whatever day the test runs.
  const day = new Date(start).toLocaleDateString("en-CA");
  assert.match(u.ws("hours", "acme", "--period", day).out, /billable hours · \d/);

  // Invoices need a business name; the rest is made without one.
  const first = u.ws("make", "acme", "invoice", "--period", day);
  assert.equal(first.code, 1);
  assert.match(first.out, /setup --from/);
  assert.match(u.ws("setup", "--from", "Lena Ortiz").out, /Lena Ortiz/);
  const made = u.ws("make", "acme", "all", "--period", day);
  assert.equal(made.code, 0, made.out);
  assert.doesNotMatch(made.out, /stamp/i);
  const docs = (d) => readdirSync(join(u.out, "acme", d));
  assert.ok(docs("timesheet").some((f) => f.endsWith(".xlsx")));
  assert.ok(docs("report").some((f) => f.endsWith(".pdf")));
  assert.ok(docs("invoice").some((f) => f.endsWith(".pdf")));
  assert.equal(readFileSync(join(u.out, "acme/report", docs("report")[0])).subarray(0, 5).toString(), "%PDF-");
  assert.equal(readFileSync(join(u.out, "acme/timesheet", docs("timesheet")[0])).subarray(0, 2).toString(), "PK");
  const inv = join(u.out, "acme/invoice", docs("invoice").find((f) => f.endsWith(".json")));
  assert.equal(JSON.parse(readFileSync(inv, "utf8")).sessions.length, 2);
  const ok = u.ws("verify", inv);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /2 records match/);
  assert.doesNotMatch(ok.out, /stamped/);
  assert.equal(u.ws("verify").code, 0);

  // More work in the same session after the invoice is fine.
  u.hook("claude-code", { session_id: "r2", cwd: dir, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "more.css" } });
  assert.equal(u.ws("verify", inv).code, 0);

  // Dropping a session from the invoice's list breaks its root.
  const dropped = inv.replace(".json", "-dropped.json");
  const data = JSON.parse(readFileSync(inv, "utf8"));
  writeFileSync(dropped, JSON.stringify({ ...data, sessions: data.sessions.slice(1) }));
  assert.equal(u.ws("verify", dropped).code, 1);

  const recs = join(u.env.WORKSTAMP_HOME, "records");
  const file = readdirSync(recs).flatMap((m) => readdirSync(join(recs, m)).map((f) => join(recs, m, f))).find((f) => f.endsWith("-r2.jsonl"));
  const lines = readFileSync(file, "utf8").trim().split("\n");
  for (const broken of [lines.slice(0, 2).concat(lines.slice(3)), [lines[0], lines[2], lines[1], ...lines.slice(3)], lines.map((l) => l.replace("style.css", "x.css"))]) {
    writeFileSync(file, broken.join("\n") + "\n");
    assert.equal(u.ws("verify").code, 1);
    const r = u.ws("verify", inv);
    assert.equal(r.code, 1);
    assert.match(r.out, /✗/);
  }
});

test("paid commands explain themselves offline instead of crashing", () => {
  const u = user();
  const dir = u.work("acme");
  u.record({ id: "p1", cwd: dir, start: Date.now() - 2 * 3600e3, minutes: 30, files: ["a.ts"] });
  assert.match(u.ws("assign", "latest", "acme").out, /Added client acme/);
  const noStack = (r) => assert.doesNotMatch(r.out, /at .*\.mjs:\d+/);

  const r = u.ws("login", "a@b.co");
  assert.equal(r.code, 1);
  assert.match(r.out, /Couldn't reach/);
  noStack(r);
  for (const args of [["plan"], ["plan", "--start"], ["sync"], ["sync", "--quiet"], ["status"]]) {
    const out = u.ws(...args);
    assert.equal(out.code, 1, args.join(" "));
    assert.match(out.out, /Sign in first/);
    noStack(out);
  }
  for (const flag of ["--email", "--to-client"]) {
    const out = u.ws("make", "acme", "timesheet", flag);
    assert.equal(out.code, 1);
    assert.match(out.out, /needs Workstamp Professional/);
    noStack(out);
  }
  assert.equal(u.ws("make", "acme", "timesheet").code, 0, "making documents by hand stays free and offline");

  // No record key until the first sync; the command says how to get one.
  const key = u.ws("key");
  assert.equal(key.code, 0);
  assert.match(key.out, /No record key yet/);
  assert.match(key.out, /workstamp sync/);
  assert.match(key.out, /key --use/);
  const short = u.ws("key", "--use", "ABCD-EFGH");
  assert.equal(short.code, 1);
  assert.match(short.out, /recovery code isn't complete/);
  noStack(short);
  assert.match(u.ws("key").out, /No record key yet/, "a bad code isn't saved");

  assert.equal(u.ws("nonsense").code, 1);
  assert.equal(u.ws("deliver").code, 1, "delivery is the server's job now");
  assert.match(u.ws("help").out, /workstamp make <client>/);
});
