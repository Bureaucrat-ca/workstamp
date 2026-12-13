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
const spawn = (u, input) => spawnSync("node", [new URL("../../hooks/record.mjs", import.meta.url).pathname, "claude-code"], { input, env: u.env, encoding: "utf8" });

test("report and verify work offline; edits, deletions and reorders are caught", () => {
  const u = user();
  const dir = u.work("acme/site");
  u.session("claude-code", "r1", dir, ["index.html"]);
  u.session("codex", "r2", dir, ["style.css"]);
  u.ws("client", "add", "acme", join(u.dir, "work/acme"), "--rate", "90");
  const rep = u.ws("report", "--client", "acme", "--out", "acme.md");
  assert.equal(rep.code, 0, rep.out);
  const md = readFileSync(join(u.dir, "acme.md"), "utf8");
  assert.match(md, /\| Date \|/);
  assert.match(md, /root [0-9a-f]{64}/);
  assert.equal(u.ws("verify", "acme.md").code, 0);
  assert.equal(u.ws("verify").code, 0);

  // More work in the same session after the report is fine.
  u.hook("codex", { session_id: "r2", cwd: dir, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "more.css" } });
  assert.equal(u.ws("verify", "acme.md").code, 0);

  const recs = join(u.env.WORKSTAMP_HOME, "records");
  const month = readdirSync(recs)[0];
  const file = join(recs, month, readdirSync(join(recs, month)).find((f) => f.startsWith("codex")));
  const lines = readFileSync(file, "utf8").trim().split("\n");
  for (const broken of [lines.slice(0, 2).concat(lines.slice(3)), [lines[0], lines[2], lines[1], ...lines.slice(3)], lines.map((l) => l.replace("style.css", "x.css"))]) {
    writeFileSync(file, broken.join("\n") + "\n");
    assert.equal(u.ws("verify").code, 1);
    assert.equal(u.ws("verify", "acme.md").code, 1);
  }
});

test("paid commands explain themselves offline instead of crashing", () => {
  const u = user();
  const r = u.ws("login", "a@b.co");
  assert.equal(r.code, 1);
  assert.match(r.out, /Couldn't reach/);
  assert.doesNotMatch(r.out, /at .*\.mjs:\d+/);
  assert.match(u.ws("plan").out, /Sign in first/);
  assert.equal(u.ws("nonsense").code, 1);
  assert.match(u.ws("help").out, /workstamp invoice/);
});
