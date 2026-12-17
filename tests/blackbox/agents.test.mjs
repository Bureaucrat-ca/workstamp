// Real coding agents, each running a tiny task with the plugin installed. They spend tokens,
// so they only run with WORKSTUB_REAL_AGENTS=1:
//   WORKSTUB_REAL_AGENTS=1 node --test tests/blackbox/agents.test.mjs
// Claude Code uses the signed-in account; Codex uses OpenRouter (OPENROUTER_API_KEY).
import "../tmp.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accountApi, signIn, startServer, user } from "./harness.mjs";
import { age, claudeSession } from "./transcripts.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const real = process.env.WORKSTUB_REAL_AGENTS === "1";
const CODEX = [process.env.CODEX_BIN, join(homedir(), ".local/codex/bin/codex")].find((p) => p && existsSync(p));

// Codex leaves an app-server daemon running for its home (sometimes started after it exits):
// stop it, and anything else still running from that home, before removing the home.
const stopCodex = (env) => {
  spawnSync(CODEX, ["app-server", "daemon", "stop"], { env, encoding: "utf8", timeout: 30_000 });
  spawnSync("pkill", ["-f", env.CODEX_HOME + "/"]);
};

// What the plugin's helper sees afterwards: the session recorded, intact, and assignable.
function expectRecorded(u, agent, file) {
  const status = JSON.parse(u.ws("status", "--json").out);
  assert.equal(status.recording.last?.agent, agent, JSON.stringify(status));
  assert.equal(status.recording.broken, 0);
  const assigned = u.ws("assign", "latest", "t");
  assert.equal(assigned.code, 0, assigned.out);
  const files = spawnSync("grep", ["-rh", file, u.env.WORKSTUB_HOME], { encoding: "utf8" }).stdout;
  const tools = spawnSync("sh", ["-c", 'cat "$0"/records/*/*.jsonl | grep \'"ev":"tool"\'', u.env.WORKSTUB_HOME], { encoding: "utf8" }).stdout;
  assert.ok(files.includes(file), `${agent} edit of ${file} wasn't recorded; tool events:\n${tools}`);
}

// And the agent can read the session back: its timeline, and what was said (workstub chat), from
// the transcript the agent wrote. chat: the output of `chat latest`, taken while the transcript was there.
function expectReadBack(u, file, chat = u.ws("chat", "latest")) {
  assert.equal(chat.code, 0, chat.out);
  assert.match(chat.out, /you: Create a file named hello\.txt/, chat.out);
  assert.ok(chat.out.includes(file), chat.out);
  assert.match(chat.out, /from the transcript on this computer/);
  const tl = u.ws("session", "latest");
  assert.equal(tl.code, 0, tl.out);
  assert.match(tl.out, /record intact/);
  assert.ok(tl.out.includes(file), tl.out);
}

// The real agent signs in with your own Claude Code credentials, copied into the test's own config
// folder: everything else it sees (sessions to import, settings) is the test's, never yours.
function signedInClaude(u) {
  const { CLAUDE_CODE_SESSION_ID, ...env } = u.env;
  void CLAUDE_CODE_SESSION_ID;
  mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  copyFileSync(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), ".credentials.json"), join(env.CLAUDE_CONFIG_DIR, ".credentials.json"));
  return env;
}

test("Claude Code records a real session through the plugin", { skip: !real && "set WORKSTUB_REAL_AGENTS=1" }, () => {
  const u = user();
  const cwd = u.work("claude");
  // Claude Code signed in with your credentials, in the test's own config folder.
  const env = signedInClaude(u);
  const r = spawnSync("claude", ["-p", "--plugin-dir", ROOT, "--permission-mode", "acceptEdits", "--model", "haiku", "Create a file named hello.txt containing the word hi. Do nothing else."], { cwd, env, encoding: "utf8", timeout: 180_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(cwd, "hello.txt")));
  expectRecorded(u, "claude-code", "hello.txt");
  expectReadBack(u, "hello.txt");
});

// Task lines: the session-start note asks the agent to run `workstub task` as it starts each task
// for the user. Asked for two different things, Claude Code names two tasks in the record.
test("Claude Code names each task it starts with workstub task", { skip: !real && "set WORKSTUB_REAL_AGENTS=1" }, (tc) => {
  const u = user();
  const cwd = u.work("tasks");
  writeFileSync(join(u.env.WORKSTUB_HOME, "places.tsv"), "computer\tAcme\n");
  const env = signedInClaude(u);
  const prompt = "Two separate tasks. First: create a file notes.txt containing the word draft. Second, a different task: create a file todo.txt listing three fruits, one per line.";
  const r = spawnSync("claude", ["-p", "--plugin-dir", ROOT, "--allowedTools", "Bash,Write,Edit,Read", "--model", "haiku", "--", prompt], { cwd, env, encoding: "utf8", timeout: 240_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(cwd, "notes.txt")) && existsSync(join(cwd, "todo.txt")), r.stdout);
  const record = spawnSync("sh", ["-c", 'cat "$0"/records/*/claude-code-*.jsonl', u.env.WORKSTUB_HOME], { encoding: "utf8" }).stdout.trim().split("\n").map((l) => JSON.parse(l));
  const tasks = record.filter((e) => e.ev === "task" && !e.update).map((e) => e.task);
  tc.diagnostic(`tasks: ${JSON.stringify(tasks)}`);
  assert.ok(tasks.length >= 2, `${JSON.stringify(tasks)}\n---\n${r.stdout}`);
  assert.ok(tasks.every((t) => t.length > 3 && t.length <= 100));
});

// The describe skill: Claude Code, asked as the import's last step would, reads an imported
// session's chat in short and saves a client-facing line for it, never a count of tool calls.
test("Claude Code describes an imported session with the describe skill", { skip: !real && "set WORKSTUB_REAL_AGENTS=1" }, (tc) => {
  const u = user();
  const cwd = u.work("acme");
  const MIN = 60e3;
  let t = Date.now() - 26 * 3600e3;
  if (new Date(t).getDate() !== new Date(t + 40 * MIN).getDate()) t -= 60 * MIN; // one day's work, whatever the time
  const steps = [{ at: t, prompt: "The deploy script fails its TLS check against the new staging host. Fix it." }];
  for (let m = 4; m < 40; m += 4) steps.push({ at: t + m * MIN, tool: "Bash", input: { command: "sh deploy.sh --check" } });
  steps.push({ at: t + 40 * MIN, reply: true, text: "Fixed: deploy.sh now trusts the staging host's new certificate authority, and the TLS check passes." });
  claudeSession(u, { id: "past-deploy", cwd, steps });
  age(u.env.CLAUDE_CONFIG_DIR, t + 60 * MIN);
  assert.match(u.ws("import").out, /Imported 1 session/);
  assert.equal(u.ws("assign", "claude-code-past-deploy", "Acme").code, 0);
  // As setup leaves it: the computer answered, so the session doesn't open on that question.
  assert.equal(u.ws("assign", "--computer", "Acme").code, 0);
  const env = signedInClaude(u);
  const r = spawnSync("claude", ["-p", "--plugin-dir", ROOT, "--allowedTools", "Bash", "--model", "haiku", "I just imported my past sessions into Workstub. Describe them."], { cwd, env, encoding: "utf8", timeout: 300_000 });
  assert.equal(r.status, 0, r.stderr);
  // The day's line, as the user's session list shows it (each day of work is described).
  const line = JSON.parse(u.ws("sessions", "--json").out).sessions.find((x) => x.id === "claude-code-past-deploy")?.description ?? "no summary yet";
  assert.doesNotMatch(line, /no summary yet|tool calls?/i, `${line}\n---\n${r.stdout}`);
  assert.ok(line.length <= 100 && !line.includes("\n"), line);
  assert.match(line, /TLS|certificate|deploy/i, line);
  tc.diagnostic(`described as: ${line}`);
  // Left to describe: at most the describing session itself (a minute, billed exactly since
  // 2026-12-14), never the imported one.
  assert.ok(!JSON.parse(u.ws("describe", "--json").out).sessions.some((x) => x.id === "claude-code-past-deploy"));
});

// One sign-in: Claude Code gets the workstub MCP server's headers from the plugin's helper
// (plugin.json headersHelper -> workstub token), which asks the account for an MCP token with this
// computer's sign-in. A local stand-in for the account sees that request; it answers no token, so
// nothing is sent to workstub.dev and Claude Code falls back to its own sign-in. (Claude Code
// connects a plugin's MCP server when the model first looks for its tools, hence the prompt.)
test("Claude Code asks the plugin's helper for the MCP server's headers", { skip: !real && "set WORKSTUB_REAL_AGENTS=1" }, async () => {
  const seen = [];
  const account = createServer((req, res) => { seen.push(`${req.method} ${req.url} ${req.headers.authorization || ""}`); res.writeHead(404); res.end(); });
  await new Promise((ok) => account.listen(0, "127.0.0.1", ok));
  try {
    const u = user();
    const env = signedInClaude(u);
    env.WORKSTUB_API = `http://127.0.0.1:${account.address().port}`;
    mkdirSync(env.WORKSTUB_HOME, { recursive: true });
    writeFileSync(join(env.WORKSTUB_HOME, "account.json"), JSON.stringify({ email: "a@example.com", session: "sess-headers" }));
    const r = await new Promise((done) => {
      const p = spawn("claude", ["-p", "--plugin-dir", ROOT, "--model", "haiku", "Call the workstub MCP server's list_clients tool and say what it answered."], { cwd: u.work("headers"), env, stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      p.stderr.on("data", (d) => (err += d));
      const t = setTimeout(() => p.kill(), 180_000);
      p.on("close", (code) => { clearTimeout(t); done({ code, err }); });
    });
    assert.equal(r.code, 0, r.err);
    assert.ok(seen.includes("POST /api/token/mcp Bearer sess-headers"), JSON.stringify(seen));
  } finally { account.close(); }
});

test("Codex records a real session through the plugin", { skip: (!real && "set WORKSTUB_REAL_AGENTS=1") || (!CODEX && "codex not installed") || (!process.env.OPENROUTER_API_KEY && "OPENROUTER_API_KEY not set") }, (t) => {
  const u = user();
  const cwd = u.work("codex");
  // Codex refuses some setup under /tmp, so its home lives in ~/.cache for the test.
  const codexHome = mkdtempSync(join(homedir(), ".cache", "workstub-codex-"));
  writeFileSync(join(codexHome, "config.toml"), `model = "openai/gpt-5-mini"
model_provider = "openrouter"

[model_providers.openrouter]
name = "OpenRouter"
base_url = "https://openrouter.ai/api/v1"
env_key = "OPENROUTER_API_KEY"
wire_api = "responses"
`);
  const env = { ...u.env, CODEX_HOME: codexHome };
  // Installed the way a user does it, from this checkout instead of GitHub.
  for (const args of [["plugin", "marketplace", "add", ROOT.replace(/\/$/, "")], ["plugin", "add", "workstub@workstub"]]) {
    const step = spawnSync(CODEX, args, { env, encoding: "utf8", timeout: 60_000 });
    assert.equal(step.status, 0, args.join(" ") + ": " + step.stderr);
  }
  const r = spawnSync(CODEX, ["exec", "--dangerously-bypass-hook-trust", "--skip-git-repo-check", "--sandbox", "workspace-write", "Create a file named hello.txt containing the word hi. Do nothing else."], { cwd, env, encoding: "utf8", timeout: 240_000 });
  stopCodex(env);
  const chat = u.run({ env }, "chat", "latest");
  rmSync(codexHome, { recursive: true, force: true });
  // OpenRouter refusing for its own load (429) says nothing about the plugin: no model ran.
  // After the work, a 429 on the model's last reply fails the run but not what is tested here.
  const busy = r.status !== 0 && /\b429\b|Too Many Requests/i.test(r.stderr);
  if (busy && !existsSync(join(cwd, "hello.txt"))) return t.skip("OpenRouter answered 429: the model never ran");
  if (!busy) assert.equal(r.status, 0, r.stderr.slice(-2000));
  // gpt-5-mini sometimes ends its turn without the edit (about 1 run in 10). If the hooks recorded
  // the session, the plugin did its part: nothing more here is about the plugin.
  if (!existsSync(join(cwd, "hello.txt"))) {
    assert.equal(JSON.parse(u.ws("status", "--json").out).recording.last?.agent, "codex", `the hooks didn't run\n${r.stdout.slice(-2000)}\n${r.stderr.slice(-2000)}`);
    return t.skip("the model made no edit; the hooks recorded the session");
  }
  expectRecorded(u, "codex", "hello.txt");
  expectReadBack(u, "hello.txt", chat);
});

// Codex's footer, which only its terminal UI draws: run in a pseudo-terminal (util-linux script),
// signed in to a local server, with the status line installed the way the skill does it.
test("Codex shows the Workstub status line in its footer", { skip: (!real && "set WORKSTUB_REAL_AGENTS=1") || (!CODEX && "codex not installed") || (!process.env.OPENROUTER_API_KEY && "OPENROUTER_API_KEY not set") || (process.platform !== "linux" && "needs util-linux script") }, async () => {
  const server = await startServer();
  try {
    const u = user(server);
    await signIn(server, u, "codex-footer@example.com");
    const api = accountApi(server, u);
    assert.equal((await api("PUT", "/v1/clients/acme", { rate: 100 })).status, 200);
    assert.equal((await api("POST", "/v1/entries", { client: "acme", date: server.now().toLocaleDateString("en-CA"), hours: 2, description: "Review" })).status, 200);
    // This computer's work is for acme: it keeps acme's figures (each computer keeps only its own clients').
    assert.equal(u.ws("assign", "--computer", "acme").code, 0);
    assert.equal(u.ws("sync").code, 0);
    const cwd = u.work("codex-footer");
    const codexHome = mkdtempSync(join(homedir(), ".cache", "workstub-codex-"));
    try {
      writeFileSync(join(codexHome, "config.toml"), `model = "openai/gpt-5-mini"
model_provider = "openrouter"

[model_providers.openrouter]
name = "OpenRouter"
base_url = "https://openrouter.ai/api/v1"
env_key = "OPENROUTER_API_KEY"
wire_api = "responses"

[projects."${cwd}"]
trust_level = "trusted"
`);
      const env = { ...u.env, CODEX_HOME: codexHome, TERM: "xterm-256color" };
      const installed = u.run({ env }, "statusline", "--install", "--codex");
      assert.equal(installed.code, 0, installed.out);
      const log = join(codexHome, "tty.log");
      spawnSync("timeout", ["30", "script", "-qfec", `stty cols 160 rows 40; exec '${CODEX}' 'Say hi.'`, log], { cwd, env, encoding: "utf8", timeout: 60_000 });
      const screen = readFileSync(log, "utf8").replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\x1b[()][A-Z0-9]|\x1b[=>]/g, "");
      // The terminal UI draws cell by cell, so spaces between the words may be skipped.
      assert.match(screen, /Today\s*2\s*h\s*·\s*\$200\.00/, screen.slice(-2000));
      assert.doesNotMatch(screen, /Status line (failed|unavailable|timed out)/);
    } finally {
      stopCodex({ ...u.env, CODEX_HOME: codexHome });
      rmSync(codexHome, { recursive: true, force: true });
    }
  } finally {
    server.stop();
  }
});
