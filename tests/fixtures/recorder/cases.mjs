// Hook payloads for the recorder's golden tests (tests/recorder-golden.test.mjs). Every recorder
// (record.sh + record.awk; record.ps1 under Windows PowerShell 5.1 and PowerShell 7) must turn
// each case into exactly the bytes in golden.json, so a record written on one system checks out
// on any other. Steps run in order in one fresh ~/.workstub; `input` is a payload (sent as JSON)
// or a raw string; `now` and `z` are the time and UTC offset the hook is told (WORKSTUB_NOW,
// WORKSTUB_OFFSET). `files` are written to ~/.workstub first.
import { createHash } from "node:crypto";

const place = (cwd) => createHash("sha256").update(cwd).digest("hex").slice(0, 16);
let minute = 0;
const at = () => `2026-12-08T15:${String(minute++ % 60).padStart(2, "0")}:00.000Z`;
const step = (input, more = {}) => ({ input, now: at(), z: "-0500", ...more });
const cc = (session, cwd, extra) => ({ session_id: session, cwd, transcript_path: `/home/dev/.claude/projects/x/${session}.jsonl`, ...extra });
const tool = (session, tool_name, tool_input, cwd = "/w") => step({ session_id: session, cwd, hook_event_name: "PostToolUse", tool_name, tool_input, tool_response: { ok: true, content: "SECRET CONTENT \"quoted\" \\ back" } });
const bash = (session, command) => tool(session, "Bash", { command });

const WIN = "C:\\Users\\Zoë Ünïcode\\clients\\northwind";

export const cases = [
  {
    name: "a Claude Code session from start to end",
    agent: "claude-code",
    steps: [
      step({ ...cc("abc-123", "/home/dev/clients/northwind"), hook_event_name: "SessionStart", source: "startup", model: "x" }),
      step({ ...cc("abc-123", "/home/dev/clients/northwind"), hook_event_name: "UserPromptSubmit", prompt: "fix the bug, my key is sk-live-SECRET" }),
      tool("abc-123", "Edit", { file_path: "src/pay.ts", old_string: "a", new_string: "SECRET" }),
      tool("abc-123", "MultiEdit", { file_path: "src/a.ts", edits: [{ file_path: "src/b.ts", old_string: "x" }, { file_path: "src/a.ts" }] }),
      tool("abc-123", "NotebookEdit", { notebook_path: "nb/analysis.ipynb", new_source: "print(1)" }),
      tool("abc-123", "Write", { file_path: "docs/日本語/ünïcödé 😀.md", content: "x" }),
      bash("abc-123", "STRIPE_KEY=sk_test_abcdefghijkl npm test && git commit -m 'x; y' | tee out.txt"),
      tool("abc-123", "Read", { file_path: "/etc/hosts" }),
      tool("abc-123", "mcp__workstub__entries", {}),
      step({ ...cc("abc-123", "/home/dev/clients/northwind"), hook_event_name: "Stop", stop_hook_active: false }),
      step({ ...cc("abc-123", "/home/dev/clients/northwind"), hook_event_name: "SubagentStop" }),
      step({ ...cc("abc-123", "/home/dev/clients/northwind"), hook_event_name: "SessionEnd", reason: "prompt_input_exit_and_a_much_longer_reason_than_forty_bytes" }),
    ],
  },
  {
    name: "a Codex session: apply_patch, shell and array commands",
    agent: "codex",
    steps: [
      step({ session_id: "019b-cx", cwd: "/w/api", transcript_path: null, hook_event_name: "SessionStart", source: "resume", model: "gpt" }),
      step({ session_id: "019b-cx", cwd: "/w/api", hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_use_id: "t1", tool_input: { command: "*** Begin Patch\n*** Update File: api/export.py\n@@\n-x\n+y\n*** Add File: api/csv.py\n+z\n*** Delete File: old.py  \r\n*** End Patch" } }),
      step({ session_id: "019b-cx", cwd: "/w/api", hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { command: " \n\t*** Begin Patch\n*** Update File: lead/space.py\n-old_secret_code()\n*** End Patch" } }),
      step({ session_id: "019b-cx", cwd: "/w/api", hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { input: "*** Begin Patch\n*** Add File: from/input.txt\n*** End Patch" } }),
      step({ session_id: "019b-cx", cwd: "/w/api", hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: "*** Begin Patch\n*** Update File: whole/string.rs\n*** End Patch" }),
      step({ session_id: "019b-cx", cwd: "/w/api", hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: ["bash", "-lc", "cargo test && echo done > target/log.txt"] } }),
      step({ session_id: "019b-cx", cwd: "/w/api", hook_event_name: "PostToolUse", tool_name: "shell", tool_input: { cmd: "pnpm install; uv run pytest -q" } }),
      step({ session_id: "019b-cx", cwd: "/w/api", hook_event_name: "Stop", last_assistant_message: "done" }),
      step({ session_id: "019b-cx", cwd: "/w/api", hook_event_name: "SessionEnd", reason: "exit" }),
    ],
  },
  {
    name: "native Windows: backslash paths, a non-ASCII user name and PowerShell commands",
    agent: "codex",
    steps: [
      step({ session_id: "win-1", cwd: WIN, transcript_path: "C:\\Users\\Zoë Ünïcode\\.codex\\sessions\\2026\\12\\08\\rollout.jsonl", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "win-1", cwd: WIN, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: `${WIN}\\src\\Pay Service.cs` } }),
      step({ session_id: "win-1", cwd: WIN, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "Get-ChildItem -Recurse | Select-String TODO > C:\\temp\\todo.txt; dotnet test\r\nnpm.cmd run build" } }),
      step({ session_id: "win-1", cwd: WIN, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "& \"C:\\Program Files\\Git\\bin\\git.exe\" status; C:\\tools\\node.exe script.js >> logs\\run.log" } }),
      step({ session_id: "win-1", cwd: WIN, hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\r\n*** Update File: src\\Program.cs\r\n*** End Patch\r\n" } }),
      step({ session_id: "win-1", cwd: WIN, transcript_path: "C:\\Users\\Zoë Ünïcode\\.codex\\sessions\\x.jsonl", hook_event_name: "SessionEnd", reason: "other" }),
    ],
  },
  {
    name: "escapes, emoji, control characters and lone surrogates",
    agent: "claude-code",
    steps: [
      step({ session_id: "u", cwd: "/w/café 😀 \"q\" \\ tab\t", hook_event_name: "SessionStart", source: "startup" }),
      step('{"session_id":"u","cwd":"/w","hook_event_name":"PostToolUse","tool_name":"Write","tool_input":{"file_path":"a\\u00e9\\u4e2d\\ud83d\\ude00\\ud800x\\udc00y\\u0000z\\u0001\\u001f\\b\\f\\r\\n\\/.txt"}}'),
      step({ session_id: "u", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: "del\u007f-nbsp\u00a0-soft\u00ad-ls\u2028.txt" } }),
      step({ session_id: "u", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "Ü".repeat(149) + "x" } }),
      step({ session_id: "u", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "a" + "😀".repeat(80) } }),
      step({ session_id: "u", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "T".repeat(59) + "é", tool_input: { path: "p" } }),
      step({ session_id: "u", cwd: "/w", hook_event_name: "PostToolUse", tool_input: { filePath: "camel.txt", target_file: "target.txt" } }),
    ],
  },
  {
    name: "secrets are stripped the same way everywhere",
    agent: "claude-code",
    steps: [
      bash("sec", "export OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwx"),
      bash("sec", "curl -H 'Authorization: Bearer abcdefghijklmnop1234' https://api > out/Bearer abcdefghijklmnop1234"),
      bash("sec", "git clone https://user:hunter2pass@github.com/x/y > clone.log"),
      bash("sec", "aws configure set aws_secret_access_key wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY > aws_secret_access_key wJalrXUtnFEMI"),
      bash("sec", "psql --password=supersecret > out/password=supersecret"),
      bash("sec", "echo hi > ghp_abcdefghijklmnopqrstuvwxyz0123456789"),
      bash("sec", "echo > token 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddcc"),
      bash("sec", "echo > keys/9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddccAB12"),
      tool("sec", "Edit", { file_path: "pre/x Bearer abcdefghijklmnop1234 post" }),
      tool("sec", "Edit", { file_path: "k/-----BEGIN RSA PRIVATE KEY-----abc-----END RSA PRIVATE KEY-----.pem" }),
      tool("sec", "Edit", { file_path: "AKIAABCDEFGHIJKLMNOP xoxb-1234567890-abc AIzaSyA1234567890abcdefghijklmnopqrstuv eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U" }),
      tool("sec", "Edit", { file_path: "rk_live_abcdefghijkl github_pat_11ABCDEFG0123456789_abcdefghijklmnop gho_abcdefghijklmnopqrstu" }),
      tool("sec", "Edit", { file_path: "TOKEN=\"quoted value\" api-key: 'single' --auth plain AUTH_TOKEN=[redacted] secret=" }),
      tool("sec", "Edit", { file_path: "src/components/InvoiceTable.tsx /home/dev/projects/2026-client-site-redesign-phase-two dGhpcyBpcyBhIGxvbmcgYmFzZTY0IHN0cmluZzEyMw==" }),
      tool("sec", "Edit", { file_path: "Basic dXNlcjpwYXNzd29yZDEyMzQ= and BASIC short" }),
    ],
  },
  {
    name: "commands: heredocs, quotes, redirections and subcommands",
    agent: "claude-code",
    steps: [
      bash("cmd", "cat > m.py << 'PY'\ndef mul(a,b): return a*b\nPY\n\necho '--- m.py updated ---'\n\nsed -n '1,200p' m.py"),
      bash("cmd", "npm test 2>&1 > /dev/null; echo ok >> logs/run.txt"),
      bash("cmd", "cd app && FOO=1 npm test | tee out.txt"),
      bash("cmd", "/usr/bin/python3 manage.py migrate"),
      bash("cmd", "python3 -c 'import calc; print(calc.add(2,3))' && echo \"a; \\\"b\\\" c\" || true"),
      bash("cmd", "cat <<-EOF > never/closed.txt\nbody"),
      bash("cmd", "echo \"unterminated ; quote && x"),
      bash("cmd", "a; b; c; d; e; f; g; h; i; j"),
      bash("cmd", "git status && docker compose up -d && kubectl get pods && go Test && make"),
      bash("cmd", "echo x>a.txt; echo y 1>b.txt; cmd &>c.txt; cat <in.txt >>d.txt"),
      bash("cmd", "   \t  "),
      bash("cmd", `${"x".repeat(70)} --flag`),
    ],
  },
  {
    name: "other spellings, ignored events and input that isn't a payload",
    agent: "claude-code",
    steps: [
      step(""),
      step("not json"),
      step("{}"),
      step({ hook_event_name: "PostToolUse" }),
      step({ hook_event_name: "PreToolUse", session_id: "ign" }),
      step({ hook_event_name: "Notification", session_id: "ign" }),
      step({ hookEventName: "PostToolUse", sessionId: "camel Case/ID", toolName: "Edit", toolInput: { file_path: "camel.ts" } }),
      step({ event: "UserPromptSubmit", conversation_id: "conv-1" }),
      step("\ufeff{\r\n  \"session_id\": \"pretty\",\r\n  \"hook_event_name\": \"PostToolUse\",\r\n  \"tool_name\": \"Edit\",\r\n  \"tool_input\": { \"file_path\" : \"pretty.ts\" , \"n\": 12.5e3, \"ok\": true, \"no\": null }\r\n}\r\n"),
      step('{"session_id":"dup","hook_event_name":"PostToolUse","tool_name":"Edit","tool_input":{"file_path":"first.ts","file_path":"second.ts"},"Session_ID":"x"}\n'),
    ],
  },
  {
    name: "UTC offsets, and a session crossing into a new month",
    agent: "claude-code",
    steps: [
      step({ session_id: "month", cwd: "/w", hook_event_name: "SessionStart", source: "clear" }, { now: "2026-11-30T23:59:59.999Z", z: "+0530" }),
      step({ session_id: "month", cwd: "/w", hook_event_name: "UserPromptSubmit" }, { now: "2026-12-01T00:00:00.000Z", z: "-0330" }),
      step({ session_id: "month", cwd: "/w", hook_event_name: "Stop" }, { now: "2026-12-01T00:01:00.000Z", z: "none" }),
      step({ session_id: "month", cwd: "/w", hook_event_name: "Stop" }, { now: "2026-12-01T00:02:00.000Z", z: "+5" }),
      step({ session_id: "other-month", cwd: "/w", hook_event_name: "Stop" }, { now: "2027-01-01T00:02:00.000Z", z: "+0000" }),
    ],
  },
  {
    name: "this computer not answered yet: asked who its work is for, not when the folder or session is known",
    agent: "claude-code",
    files: { "clients.txt": "Acme\nNörd & Co \"Ltd\"\n\n", "places.tsv": `${place("/known/folder")}\tAcme\nclaude-code-chosen\t-none\n` },
    steps: [
      step({ session_id: "new", cwd: "/unknown/folder", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "new", cwd: "/unknown/folder", hook_event_name: "SessionStart", source: "compact" }),
      step({ session_id: "known", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "chosen", cwd: "/unknown/folder", hook_event_name: "SessionStart", source: "resume" }),
      step({ session_id: "win", cwd: WIN, hook_event_name: "SessionStart" }),
      step({ session_id: "nocwd", hook_event_name: "SessionStart" }),
      // Installed mid-session: no start was recorded, so the session's first prompt asks; not the next.
      step({ session_id: "late", cwd: "/unknown/folder", hook_event_name: "UserPromptSubmit", prompt: "hi" }),
      step({ session_id: "late", cwd: "/unknown/folder", hook_event_name: "UserPromptSubmit", prompt: "again" }),
    ],
  },
  {
    name: "asked with no clients yet",
    agent: "codex",
    steps: [step({ session_id: "first", cwd: "/w", hook_event_name: "SessionStart", source: "startup" })],
  },
  {
    // Found by an audit: each was kept before; every recorder must strip them the same way.
    name: "secrets: quoted >, unclosed heredocs, / in URL passwords and AWS keys, more token kinds",
    agent: "claude-code",
    steps: [
      bash("q", 'git commit -m "note > mysupersecretpassword"'),
      bash("q", "psql -c \"select 1\" > out.txt; echo 'pin is > 4471'"),
      bash("q", "cat > notes <<EOF\nhunter2 > secretfile\nrm -rf x\n"),
      bash("q", "cat > k.pem <<EOF\n-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----\nEOF"),
      tool("q", "Write", { file_path: "https://bob:hu/nter2@example.com/x" }),
      tool("q", "Write", { file_path: "postgres://admin:S3cr3t!@db:5432/app" }),
      tool("q", "Write", { file_path: "/w/wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY.txt" }),
      bash("q", "echo x > /tmp/wJalrX+tnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY/out"),
      tool("q", "Write", { file_path: "/w/glpat-aBcDeFgHiJkLmNoPqRsT" }),
      tool("q", "Write", { file_path: "/w/hf_aBcDeFgHiJkLmNoPqRsTuVwXyZabcd" }),
      tool("q", "Write", { file_path: "/w/xapp-1-A0123-4567-abcdef" }),
      tool("q", "Write", { file_path: "/home/dev/projects/my-app/src/components/Button.tsx" }),
      tool("q", "Write", { file_path: "/srv/www/site2024/assets/img/logo/Header.png" }),
    ],
  },
  {
    // No setup-done in the Workstub folder: setup is offered (it asks who the session is for), at
    // each session start but not on compaction or other events, whether the folder is known or not;
    // and on the first prompt of a session that had no start (the plugin was installed mid-session).
    name: "not set up yet: setup offered when a session starts",
    agent: "claude-code",
    setUp: false,
    files: { "places.tsv": `${place("/known/folder")}\tAcme\n` },
    steps: [
      step({ session_id: "first", cwd: "/w", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "first", cwd: "/w", hook_event_name: "UserPromptSubmit" }),
      step({ session_id: "first", cwd: "/w", hook_event_name: "SessionStart", source: "compact" }),
      step({ session_id: "known", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" }),
      // Installed mid-session: the session's first prompt carries the offer; the next one doesn't.
      step({ session_id: "midway", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "set up?" }),
      step({ session_id: "midway", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "ok" }),
    ],
  },
  {
    // Codex: a newer release than this plugin (latest-release.txt, kept by workstub update-check)
    // is mentioned at each session start, with the client question or setup offer, or alone; not
    // on compaction. Not signed in, so no check is started.
    name: "Codex, a newer release out: the session start says how to update",
    agent: "codex",
    files: { "latest-release.txt": "99.0.0\n", "places.tsv": `${place("/known/folder")}\tAcme\n` },
    steps: [
      step({ session_id: "u1", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "u1", cwd: "/known/folder", hook_event_name: "SessionStart", source: "compact" }),
      step({ session_id: "u1", cwd: "/known/folder", hook_event_name: "Stop" }),
      step({ session_id: "u2", cwd: "/w/new", hook_event_name: "SessionStart", source: "startup" }),
    ],
  },
  {
    name: "Codex, not set up and a newer release out",
    agent: "codex",
    setUp: false,
    files: { "latest-release.txt": "99.0.0\n" },
    steps: [step({ session_id: "u3", cwd: "/w", hook_event_name: "SessionStart", source: "startup" })],
  },
  {
    // An older or unreadable version says nothing.
    name: "Codex, no newer release: nothing said",
    agent: "codex",
    files: { "latest-release.txt": "0.0.1\n", "places.tsv": `${place("/known/folder")}\tAcme\n` },
    steps: [step({ session_id: "u4", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" })],
  },
  {
    name: "Codex, a version that isn't one: nothing said",
    agent: "codex",
    files: { "latest-release.txt": "99.0.0; echo hi\n", "places.tsv": `${place("/known/folder")}\tAcme\n` },
    steps: [step({ session_id: "u5", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" })],
  },
  {
    // Claude Code updates plugins itself (workstub autoupdate): never told.
    name: "Claude Code is never told about releases",
    agent: "claude-code",
    files: { "latest-release.txt": "99.0.0\n", "places.tsv": `${place("/known/folder")}\tAcme\n` },
    steps: [step({ session_id: "u6", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" })],
  },
  {
    // Earlier sessions to describe (describe-due, kept by workstub describe --check): the next
    // session start whose client is known (its own choice, a folder rule or the computer's
    // answer) asks the agent to describe them, once; asking who it is for comes first.
    name: "earlier sessions to describe: the next start asks, once",
    agent: "claude-code",
    files: { "describe-due": "2\n", "places.tsv": `${place("/known/folder")}\tAcme\n` },
    steps: [
      step({ session_id: "d1", cwd: "/w/new", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "d2", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "d3", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" }),
    ],
  },
  {
    // This computer is for several clients: each new session is asked; folder rules still decide.
    name: "several clients on this computer: a new session is asked who it is for",
    agent: "claude-code",
    files: { "places.tsv": `${place("/known/folder")}\tAcme\nclaude-code-chosen\t-none\ncomputer\t-several\n` },
    steps: [
      step({ session_id: "new", cwd: "/unknown/folder", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "known", cwd: "/known/folder", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "chosen", cwd: "/unknown/folder", hook_event_name: "SessionStart", source: "resume" }),
    ],
  },
  {
    // One client (or not client work) for this computer: nothing to ask.
    name: "one client on this computer: nothing asked",
    agent: "codex",
    files: { "places.tsv": "computer\tAcme\n" },
    steps: [
      step({ session_id: "new", cwd: "/unknown/folder", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "late", cwd: "/unknown/folder", hook_event_name: "UserPromptSubmit", prompt: "hi" }),
    ],
  },
  {
    name: "not client work on this computer: nothing asked",
    agent: "claude-code",
    files: { "places.tsv": "computer\t-none\n" },
    steps: [step({ session_id: "new", cwd: "/unknown/folder", hook_event_name: "SessionStart", source: "startup" })],
  },
  {
    // One client for this computer: the session's client is known, so the description note comes.
    name: "earlier sessions to describe, one client on this computer: the next start asks",
    agent: "claude-code",
    files: { "describe-due": "1\n", "places.tsv": "computer\tAcme\n" },
    steps: [step({ session_id: "d4", cwd: "/w/new", hook_event_name: "SessionStart", source: "startup" })],
  },
  {
    // A session that never ends: a later prompt asks the agent to describe what is waiting, once;
    // nothing else is said on a later prompt.
    name: "earlier work to describe: a later prompt of a running session asks, once",
    agent: "claude-code",
    files: { "places.tsv": "computer\tAcme\n" },
    steps: [
      step({ session_id: "d5", cwd: "/w/new", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "d5", cwd: "/w/new", hook_event_name: "UserPromptSubmit", prompt: "go" }),
      step({ session_id: "d5", cwd: "/w/new", hook_event_name: "UserPromptSubmit", prompt: "more" }, { file: ["describe-due", "1\n"] }),
      step({ session_id: "d5", cwd: "/w/new", hook_event_name: "UserPromptSubmit", prompt: "again" }),
    ],
  },
  {
    // workstub task sends WorkstubTask with the agent's line for the client: kept as a task event,
    // secrets stripped like anything else; --update sends update, which renames the current task.
    // Payloads with no session or no line are ignored. Each session start (a compaction too)
    // says how, in one line, with nothing else to say.
    name: "task lines: kept, updated, secrets stripped; each session start asks for them",
    agent: "claude-code",
    files: { "places.tsv": "computer\tAcme\n" },
    steps: [
      step({ ...cc("t1", "/w/acme"), hook_event_name: "SessionStart", source: "startup" }),
      step({ ...cc("t1", "/w/acme"), hook_event_name: "UserPromptSubmit", prompt: "fix the tax rounding" }),
      step({ session_id: "t1", hook_event_name: "WorkstubTask", task: "Fix tax rounding on invoices" }),
      bash("t1", "npm test"),
      step({ session_id: "t1", hook_event_name: "WorkstubTask", task: "Fix tax rounding and totals on invoices", update: "1" }),
      step({ session_id: "t1", hook_event_name: "WorkstubTask", task: "Rotate the key sk-live-abcdefghijklmnop for Zoë \"Ü\" café 😀" }),
      step({ session_id: "t1", hook_event_name: "WorkstubTask", task: "É".repeat(250) }),
      step({ session_id: "t1", hook_event_name: "WorkstubTask", task: "" }),
      step({ hook_event_name: "WorkstubTask", task: "no session" }),
      step({ ...cc("t1", "/w/acme"), hook_event_name: "SessionStart", source: "compact" }),
      step({ session_id: "t2", hook_event_name: "SessionStart", source: "startup" }),
      step({ session_id: "t3", cwd: "/w/late", hook_event_name: "UserPromptSubmit", prompt: "hi" }),
      step({ session_id: "t3", cwd: "/w/late", hook_event_name: "UserPromptSubmit", prompt: "again" }),
    ],
  },
  {
    // A long session is asked for task lines again on a prompt when its last task (else its start)
    // is an hour old or on an earlier day, at most once an hour: being asked counts as a task.
    name: "a long session is asked again for task lines",
    agent: "claude-code",
    files: { "places.tsv": `${place("/w")}\tAcme\n` },
    steps: [
      step({ session_id: "long", cwd: "/w", hook_event_name: "SessionStart", source: "startup" }, { now: "2026-12-08T15:00:00.000Z" }),
      step({ session_id: "long", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "a" }, { now: "2026-12-08T15:30:00.000Z" }),
      step({ session_id: "long", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "b" }, { now: "2026-12-08T16:00:00.000Z" }),
      step({ session_id: "long", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "c" }, { now: "2026-12-08T16:59:00.000Z" }),
      step({ session_id: "long", hook_event_name: "WorkstubTask", task: "Fix tax rounding" }, { now: "2026-12-08T17:10:00.000Z" }),
      step({ session_id: "long", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "d" }, { now: "2026-12-08T18:09:00.000Z" }),
      step({ session_id: "long", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "e" }, { now: "2026-12-08T18:10:00.000Z" }),
      step({ session_id: "long", hook_event_name: "WorkstubTask", task: "Late fix" }, { now: "2026-12-09T04:40:00.000Z" }),
      step({ session_id: "long", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "f" }, { now: "2026-12-09T05:10:00.000Z" }),
      step({ session_id: "long", cwd: "/w", hook_event_name: "UserPromptSubmit", prompt: "g" }, { now: "2026-12-09T05:20:00.000Z" }),
      step({ session_id: "long", cwd: "/w", hook_event_name: "SessionEnd", reason: "exit" }, { now: "2026-12-09T05:30:00.000Z" }),
    ],
  },
];
