// Agent transcripts for import tests, in the formats the agents write them (the fixtures under
// tests/fixtures/transcripts are real ones with their contents removed):
//   Claude Code: <CLAUDE_CONFIG_DIR>/projects/<folder with / as ->/<session>.jsonl, one JSON
//     message per line (user prompts, assistant tool_use blocks, user tool_result blocks).
//   Codex: <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<session>.jsonl, { timestamp, type, payload }.
import { cpSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const FIXTURES = new URL("../fixtures/transcripts/", import.meta.url).pathname;

// Every file under dir looks last written at `when` (not still in progress).
export function age(dir, when = Date.now() - 2 * 3600e3) {
  for (const f of readdirSync(dir, { recursive: true })) utimesSync(join(dir, f), new Date(when), new Date(when));
}

// The real fixtures, into a user's agent folders.
export function copyFixtures(u) {
  cpSync(join(FIXTURES, "claude"), u.env.CLAUDE_CONFIG_DIR, { recursive: true });
  cpSync(join(FIXTURES, "codex"), u.env.CODEX_HOME, { recursive: true });
  age(u.env.CLAUDE_CONFIG_DIR); age(u.env.CODEX_HOME);
}

const iso = (ms) => new Date(ms).toISOString();

// A Claude Code session: steps [{ at (ms), prompt: "text" } | { at, tool, input, error? } | { at, reply: true }].
// A tool's result is written at `at` (when PostToolUse runs), its call half a second before.
export function claudeSession(u, { id, cwd, steps }) {
  const dir = join(u.env.CLAUDE_CONFIG_DIR, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const base = { sessionId: id, cwd, isSidechain: false, version: "2.1.345", entrypoint: "cli" };
  const lines = [{ type: "queue-operation", operation: "enqueue", timestamp: iso(steps[0].at - 50), sessionId: id }];
  let n = 0;
  for (const s of steps) {
    if (s.prompt) lines.push({ ...base, type: "user", timestamp: iso(s.at), uuid: `u${n++}`, promptSource: "typed", origin: { kind: "human" }, message: { role: "user", content: s.prompt } });
    else if (s.tool) {
      const tid = `toolu_${n++}`;
      lines.push({ ...base, type: "assistant", timestamp: iso(s.at - 500), uuid: `a${n}`, message: { role: "assistant", content: [{ type: "tool_use", id: tid, name: s.tool, input: s.input }] } });
      lines.push({ ...base, type: "user", timestamp: iso(s.at), uuid: `r${n}`, toolUseResult: {}, message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: s.output || "ok", ...(s.error ? { is_error: true } : {}) }] } });
    } else if (s.reply) lines.push({ ...base, type: "assistant", timestamp: iso(s.at), uuid: `a${n++}`, message: { role: "assistant", content: [{ type: "text", text: s.text || "Done." }] } });
  }
  const file = join(dir, `${id}.jsonl`);
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return file;
}

// The same session as the live hooks would have recorded it, through hooks/record.sh at each time.
export function liveSession(u, agent, { id, cwd, steps }, offset) {
  const at = (ms, payload) => u.hookAt(agent, { session_id: id, cwd, ...payload }, ms, offset(ms));
  at(steps[0].at - 100, { hook_event_name: "SessionStart", source: "startup" });
  let last = steps[0].at;
  for (const s of steps) {
    if (s.prompt) at(s.at, { hook_event_name: "UserPromptSubmit", prompt: s.prompt });
    else if (s.tool && !s.error) at(s.at, { hook_event_name: "PostToolUse", tool_name: s.tool, tool_input: s.input, tool_response: s.output || "ok" });
    else if (s.reply) at(s.at, { hook_event_name: "Stop" });
    last = s.at;
  }
  at(last + 100, { hook_event_name: "SessionEnd", reason: "exit" });
}

export const mtime = (f) => statSync(f).mtimeMs;
