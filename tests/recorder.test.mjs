import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { programs, redirects, toEvent } from "../lib/event.mjs";
import { redact } from "../lib/redact.mjs";
import { activeMs, rootOf, sessions, verifyChain } from "../lib/sessions.mjs";
import { readLines } from "../lib/store.mjs";

const HOOK = new URL("../hooks/record.mjs", import.meta.url).pathname;
beforeEach(() => { process.env.WORKSTAMP_HOME = mkdtempSync(join(tmpdir(), "ws-")); });

const hook = (agent, payload) => spawnSync("node", [HOOK, agent], { input: JSON.stringify(payload), env: process.env, encoding: "utf8" });

test("a Claude Code session is recorded as a chained file without prompts or contents", () => {
  const base = { session_id: "abc-123", cwd: "/home/dev/clients/northwind", transcript_path: "/x.jsonl" };
  hook("claude-code", { ...base, hook_event_name: "SessionStart", source: "startup" });
  hook("claude-code", { ...base, hook_event_name: "UserPromptSubmit", prompt: "fix the bug, my key is sk-live-SECRET" });
  hook("claude-code", { ...base, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "src/pay.ts", old_string: "a", new_string: "SECRET CONTENT" }, tool_response: { ok: true } });
  hook("claude-code", { ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "STRIPE_KEY=sk_test_abcdefghijkl npm test && git commit -m 'x'" } });
  hook("claude-code", { ...base, hook_event_name: "SessionEnd", reason: "exit" });

  const [s] = sessions();
  assert.equal(s.agent, "claude-code");
  assert.equal(s.tools, 2);
  assert.equal(s.prompts, 1);
  assert.deepEqual(s.files, ["src/pay.ts"]);
  assert.deepEqual(s.cmds, ["npm test", "git commit"]);
  assert.ok(s.chain.ok);
  const raw = readFileSync(s.path, "utf8");
  for (const leak of ["SECRET", "fix the bug", "sk_test", "old_string"]) assert.ok(!raw.includes(leak), `stored ${leak}`);
});

test("a Codex apply_patch records the patched files", () => {
  const patch = "*** Begin Patch\n*** Update File: api/export.py\n@@\n-x\n+y\n*** Add File: api/csv.py\n+z\n*** End Patch";
  hook("codex", { session_id: "cx1", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { input: patch } });
  assert.deepEqual(sessions()[0].files, ["api/export.py", "api/csv.py"]);
});

test("the hook never fails the agent, whatever it is sent", () => {
  for (const input of ["", "not json", "{}", JSON.stringify({ hook_event_name: "PostToolUse" })]) {
    const r = spawnSync("node", [HOOK, "claude-code"], { input, env: process.env, encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  }
});

test("changing, removing or reordering a record breaks the chain", () => {
  for (const ev of ["SessionStart", "UserPromptSubmit", "Stop", "SessionEnd"]) hook("claude-code", { session_id: "s", hook_event_name: ev });
  const path = sessions()[0].path;
  const lines = readLines(path);
  assert.ok(verifyChain(lines).ok);
  assert.equal(verifyChain([{ ...lines[0], t: "2020-01-01T00:00:00.000Z" }, ...lines.slice(1)]).ok, false);
  assert.equal(verifyChain([lines[0], ...lines.slice(2)]).ok, false);
  assert.equal(verifyChain([lines[1], lines[0], ...lines.slice(2)]).ok, false);
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n").replace("prompt", "stop") + "\n");
  assert.equal(sessions()[0].chain.ok, false);
});

test("active time skips idle gaps over ten minutes", () => {
  const at = (m) => ({ t: new Date(Date.UTC(2026, 11, 1, 9, m)).toISOString() });
  assert.equal(activeMs([at(0), at(5), at(9), at(40), at(42)]), 11 * 60_000);
  assert.equal(activeMs([at(0)]), 60_000);
});

test("the root changes when any session head changes", () => {
  const a = { id: "a", chain: { head: "1" } };
  const b = { id: "b", chain: { head: "2" } };
  assert.equal(rootOf([a, b]), rootOf([b, a]));
  assert.notEqual(rootOf([a, b]), rootOf([a, { ...b, chain: { head: "3" } }]));
});

test("secrets are stripped", () => {
  const cases = [
    "export OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwx",
    "curl -H 'Authorization: Bearer abcdefghijklmnop1234' https://api",
    "git clone https://user:hunter2pass@github.com/x/y",
    "aws configure set aws_secret_access_key wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    "psql --password=supersecret",
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  ];
  for (const c of cases) {
    const out = redact(c);
    assert.match(out, /\[redacted\]/, c);
    for (const s of ["sk-proj-abc", "abcdefghijklmnop1234", "hunter2pass", "wJalrXUtnFEMI", "supersecret", "ghp_abc"]) assert.ok(!out.includes(s), `${c} -> ${out}`);
  }
  assert.equal(redact("npm run build"), "npm run build");
  assert.equal(redact("src/components/InvoiceTable.tsx"), "src/components/InvoiceTable.tsx");
  const dir = "/tmp/claude-1000/s/340954943585/scratchpad/e2e/proj";
  assert.equal(redact(dir), dir);
  assert.equal(redact("/home/dev/projects/2026-client-site-redesign-phase-two"), "/home/dev/projects/2026-client-site-redesign-phase-two");
  assert.match(redact("token 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddcc"), /\[redacted\]/);
});

test("only program names are kept from commands", () => {
  assert.deepEqual(programs("cd app && FOO=1 npm test | tee out.txt"), ["cd", "npm test", "tee"]);
  assert.deepEqual(programs("/usr/bin/python3 manage.py migrate"), ["python3"]);
  assert.deepEqual(programs("python3 -c 'import calc; print(calc.add(2,3))' && echo \"a; b\""), ["python3", "echo"]);
});

test("files written by shell redirection are recorded, heredoc bodies are not commands", () => {
  const codex = "cat > m.py << 'PY'\ndef mul(a,b): return a*b\nPY\n\necho '--- m.py updated ---'\n\nsed -n '1,200p' m.py";
  assert.deepEqual(programs(codex), ["cat", "echo", "sed"]);
  assert.deepEqual(redirects(codex), ["m.py"]);
  assert.deepEqual(redirects("npm test 2>&1 > /dev/null; echo ok >> logs/run.txt"), ["logs/run.txt"]);
  hook("codex", { session_id: "c", hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: codex } });
  assert.deepEqual(sessions()[0].files, ["m.py"]);
});

test("events the recorder ignores produce nothing", () => {
  assert.equal(toEvent("x", { hook_event_name: "PreToolUse", session_id: "s" }), null);
  assert.equal(toEvent("x", { hook_event_name: "Stop" }), null);
});
