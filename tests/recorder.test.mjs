import "./tmp.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { activeMs, rootOf, sessions, verifyChain } from "../lib/sessions.mjs";
import { readLines } from "../lib/store.mjs";
import { hook, hookAsync } from "./recorders.mjs";
import { recordSession, samplePayloads } from "./sample.mjs";

beforeEach(() => { process.env.WORKSTUB_HOME = mkdtempSync(join(tmpdir(), "ws-")); });

// What the recorder keeps from one shell command: { cmd, files } of the stored event.
let n = 0;
function bash(command) {
  const session = `b${n++}`;
  hook("claude-code", { session_id: session, cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command } });
  const s = sessions().find((x) => x.session === session || x.id.endsWith(session));
  return { cmd: s.cmds, files: s.files, raw: readFileSync(s.path, "utf8") };
}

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

test("where the agent keeps the session's transcript is recorded at start and end, never its contents", () => {
  const base = { session_id: "tp1", cwd: "/w", transcript_path: "/home/dev/.claude/projects/-w/tp1.jsonl" };
  hook("claude-code", { ...base, hook_event_name: "SessionStart", source: "startup" });
  hook("claude-code", { ...base, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "a.ts" } });
  hook("claude-code", { ...base, hook_event_name: "SessionEnd", reason: "exit" });
  const [s] = sessions();
  assert.ok(s.chain.ok, s.chain.why);
  assert.equal(s.transcript, base.transcript_path);
  assert.equal(readLines(s.path).filter((l) => l.transcript).length, 2);
});

test("a Codex apply_patch records the patched files", () => {
  const patch = "*** Begin Patch\n*** Update File: api/export.py\n@@\n-x\n+y\n*** Add File: api/csv.py\n+z\n*** End Patch";
  hook("codex", { session_id: "cx1", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { input: patch } });
  assert.deepEqual(sessions()[0].files, ["api/export.py", "api/csv.py"]);
});

test("a Codex apply_patch sent as a command records the patched files, never the patch's lines", () => {
  // What Codex 0.177 sends: the patch as tool_input.command.
  const patch = "*** Begin Patch\n*** Update File: api/pay.py\n@@\n-old_secret_code()\n+new_secret_code()\n*** End Patch";
  hook("codex", { session_id: "cx2", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { command: patch } });
  const [s] = sessions();
  assert.deepEqual(s.files, ["api/pay.py"]);
  assert.deepEqual(s.cmds, []);
  assert.ok(!readFileSync(s.path, "utf8").includes("secret_code"));
});

test("the hook never fails the agent, whatever it is sent", () => {
  for (const input of ["", "not json", "{}", JSON.stringify({ hook_event_name: "PostToolUse" })]) {
    const r = hook("claude-code", input);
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
  assert.equal(activeMs([at(0)]), 0);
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
    "curl -H 'Authorization: Bearer abcdefghijklmnop1234' https://api > out/Bearer abcdefghijklmnop1234",
    "git clone https://user:hunter2pass@github.com/x/y > clone.log",
    "aws configure set aws_secret_access_key wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY > aws_secret_access_key wJalrXUtnFEMI",
    "psql --password=supersecret > out/password=supersecret",
    "echo hi > ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "echo > token 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddcc",
    "echo > keys/9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddccAB12",
  ];
  for (const c of cases) {
    const { raw } = bash(c);
    for (const s of ["sk-proj-abc", "abcdefghijklmnop1234", "hunter2pass", "wJalrXUtnFEMI", "supersecret", "ghp_abc", "9f8e7d6c"]) assert.ok(!raw.includes(s), `${c} -> ${raw}`);
  }
  const keep = ["src/components/InvoiceTable.tsx", "/tmp/claude-1000/s/340954943585/scratchpad/e2e/proj", "/home/dev/projects/2026-client-site-redesign-phase-two"];
  for (const f of keep) assert.deepEqual(bash(`echo x > ${f}`).files, [f]);
  assert.deepEqual(bash("npm run build").cmd, ["npm run"]);
});

test("only program names are kept from commands", () => {
  assert.deepEqual(bash("cd app && FOO=1 npm test | tee out.txt").cmd, ["cd", "npm test", "tee"]);
  assert.deepEqual(bash("/usr/bin/python3 manage.py migrate").cmd, ["python3"]);
  assert.deepEqual(bash("python3 -c 'import calc; print(calc.add(2,3))' && echo \"a; b\"").cmd, ["python3", "echo"]);
});

test("files written by shell redirection are recorded, heredoc bodies are not commands", () => {
  const codex = "cat > m.py << 'PY'\ndef mul(a,b): return a*b\nPY\n\necho '--- m.py updated ---'\n\nsed -n '1,200p' m.py";
  const { cmd, files } = bash(codex);
  assert.deepEqual(cmd, ["cat", "echo", "sed"]);
  assert.deepEqual(files, ["m.py"]);
  assert.deepEqual(bash("npm test 2>&1 > /dev/null; echo ok >> logs/run.txt").files, ["logs/run.txt"]);
});

test("text in any script, with escapes and emoji, is stored so the chain checks out", () => {
  hook("claude-code", { session_id: "u", cwd: "/w/café 😀 \"q\" \\ tab\t", hook_event_name: "SessionStart", source: "startup" });
  hook("claude-code", { session_id: "u", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: "docs/日本語/ünïcödé.md", content: "x" } });
  const s = sessions()[0];
  assert.ok(s.chain.ok, s.chain.why);
  assert.equal(s.cwd, "/w/café 😀 \"q\" \\ tab\t");
  assert.deepEqual(s.files, ["docs/日本語/ünïcödé.md"]);
});

test("tool calls finishing together still make one unbroken chain", async () => {
  const run = (i) => hookAsync("claude-code", { session_id: "par", hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: `f${i}.ts` } });
  await Promise.all(Array.from({ length: 12 }, (_, i) => run(i)));
  const s = sessions()[0];
  assert.equal(s.chain.count, 12);
  assert.ok(s.chain.ok, s.chain.why);
});

test("events the recorder ignores produce nothing", () => {
  hook("x", { hook_event_name: "PreToolUse", session_id: "s" });
  hook("x", { hook_event_name: "Stop" });
  assert.equal(sessions().length, 0);
});

// tests/sample.mjs records the billing and API tests' sessions fast (one sh + awk per event,
// chained in node); it must write exactly what record.sh writes, one event at a time.
test("sample sessions are recorded byte for byte as record.sh records them", () => {
  const sessions = [
    { agent: "claude-code", id: "s1", cwd: "/w/café \"q\"", start: "2026-11-30T23:30:00-05:00", minutes: 50, files: ["src/a.ts", "docs/ü.md"] }, // crosses into December
    { agent: "codex", id: "s2", cwd: "/w", start: "2026-11-01T00:30:00-04:00", minutes: 40, every: 7 },
    { agent: "claude-code", id: "s3", cwd: "/w", start: "2026-12-02T09:00:00-05:00", minutes: 12, zone: false },
    { agent: "claude-code", id: "s1", cwd: "/w/café \"q\"", start: "2026-12-03T10:00:00-05:00", minutes: 9 }, // resumed: same file
  ];
  const fast = mkdtempSync(join(tmpdir(), "ws-fast-")), slow = mkdtempSync(join(tmpdir(), "ws-slow-"));
  process.env.WORKSTUB_HOME = fast;
  for (const s of sessions) recordSession(s);
  for (const s of sessions) for (const { ms, p, zone } of samplePayloads(s)) {
    hook(s.agent, p, { ...process.env, WORKSTUB_HOME: slow, WORKSTUB_NOW: new Date(ms).toISOString(), WORKSTUB_OFFSET: zone });
  }
  const files = (home) => readdirSync(join(home, "records"), { recursive: true }).map(String).filter((f) => f.endsWith(".jsonl")).sort();
  assert.deepEqual(files(fast), files(slow));
  assert.equal(files(slow).length, 3);
  for (const f of files(slow)) assert.equal(readFileSync(join(fast, "records", f), "utf8"), readFileSync(join(slow, "records", f), "utf8"), f);
});

// Gaps an audit found (tests/fixtures/recorder/cases.mjs has them too, for every recorder).
test("secrets are stripped: quoted >, unclosed heredocs, / in URL passwords and AWS keys, GitLab, Hugging Face and Slack app tokens", () => {
  const file = (p) => {
    const session = `f${n++}`;
    hook("claude-code", { session_id: session, cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: p } });
    const s = sessions().find((x) => x.id.endsWith(session));
    return readFileSync(s.path, "utf8");
  };
  // Text in quotes after > is a message, not a file.
  assert.deepEqual(bash('git commit -m "note > mysupersecretpassword"').files, []);
  assert.deepEqual(bash("psql -c \"select 1\" > out.txt; echo 'pin is > 4471'").files, ["out.txt"]);
  // A heredoc never closed is data to the end, not commands or redirections.
  const open = bash("cat > notes <<EOF\nhunter2 > secretfile\nrm -rf x\n");
  assert.deepEqual(open.cmd, ["cat"]);
  assert.deepEqual(open.files, ["notes"]);
  for (const [path, secret] of [
    ["https://bob:hu/nter2@example.com/x", "hu/nter2"],
    ["/w/wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY.txt", "bPxRfiCY"],
    ["/w/glpat-aBcDeFgHiJkLmNoPqRsT", "glpat-"],
    ["/w/hf_aBcDeFgHiJkLmNoPqRsTuVwXyZabcd", "hf_aBc"],
    ["/w/xapp-1-A0123-4567-abcdef", "xapp-"],
  ]) {
    const raw = file(path);
    assert.ok(!raw.includes(secret), `${path}: ${raw}`);
    assert.match(raw, /\[redacted\]/);
  }
  // Ordinary paths stay.
  for (const p of ["/home/dev/projects/my-app/src/components/Button.tsx", "/srv/www/site2024/assets/img/logo/Header.png", "/home/u/clients/acme-merger-secret-project/plan.md"]) assert.ok(file(p).includes(JSON.stringify(p)), p);
});

// The Mac's awk (the one true awk) sometimes got match() wrong on tolower(s) itself, a few runs in
// a hundred ("BASIC C short"): the redaction functions, run in many processes, always agree.
test("record.awk's redaction gives the same answer every run, under any awk", async () => {
  const { spawnSync } = await import("node:child_process");
  const src = readFileSync(new URL("../hooks/record.awk", import.meta.url), "utf8");
  const fn = (name) => src.slice(src.indexOf(`function ${name}(`), src.indexOf("\n}\n", src.indexOf(`function ${name}(`)) + 3);
  const prog = fn("bearer") + fn("assign") + `BEGIN { Q = "\\""; for (i = 0; i < 500; i++) c[bearer("Basic dXNlcjpwYXNzd29yZDEyMzQ= and BASIC short") "|" assign("TOKEN=abc AUTH_TOKEN=x secret=")]++; for (k in c) print k }`;
  const dir = mkdtempSync(join(tmpdir(), "ws-awk-"));
  writeFileSync(join(dir, "t.awk"), prog);
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    const r = spawnSync("awk", ["-f", join(dir, "t.awk")], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
    assert.equal(r.status, 0, r.stderr);
    for (const line of r.stdout.split("\n").filter(Boolean)) seen.add(line);
  }
  assert.deepEqual([...seen], ["Basic [redacted] and BASIC short|TOKEN=[redacted] AUTH_TOKEN=[redacted] secret="]);
});
