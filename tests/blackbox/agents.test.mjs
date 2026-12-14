// Real coding agents, each running a tiny task with the plugin installed. They spend tokens,
// so they only run with WORKSTUB_REAL_AGENTS=1:
//   WORKSTUB_REAL_AGENTS=1 node --test tests/blackbox/agents.test.mjs
// Claude Code uses the signed-in account; Codex uses OpenRouter (OPENROUTER_API_KEY).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accountApi, signIn, startServer, user } from "./harness.mjs";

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
  assert.ok(files.includes(file), `${agent} edit of ${file} wasn't recorded`);
}

test("Claude Code records a real session through the plugin", { skip: !real && "set WORKSTUB_REAL_AGENTS=1" }, () => {
  const u = user();
  const cwd = u.work("claude");
  // Claude Code signed in as this computer's user (the harness gives each user their own CLAUDE_CONFIG_DIR).
  const { CLAUDE_CONFIG_DIR, ...env } = u.env;
  if (process.env.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;
  void CLAUDE_CONFIG_DIR;
  const r = spawnSync("claude", ["-p", "--plugin-dir", ROOT, "--permission-mode", "acceptEdits", "--model", "haiku", "Create a file named hello.txt containing the word hi. Do nothing else."], { cwd, env, encoding: "utf8", timeout: 180_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(cwd, "hello.txt")));
  expectRecorded(u, "claude-code", "hello.txt");
});

test("Codex records a real session through the plugin", { skip: (!real && "set WORKSTUB_REAL_AGENTS=1") || (!CODEX && "codex not installed") || (!process.env.OPENROUTER_API_KEY && "OPENROUTER_API_KEY not set") }, () => {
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
  rmSync(codexHome, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr.slice(-2000));
  assert.ok(existsSync(join(cwd, "hello.txt")), "codex didn't create the file");
  expectRecorded(u, "codex", "hello.txt");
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
