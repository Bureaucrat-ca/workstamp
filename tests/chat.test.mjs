// workstub chat: a session's conversation, read back from the agent's transcript (Claude Code or
// Codex), compact and redacted, for the agent to check what was done (lib/chat.mjs).
import assert from "node:assert/strict";
import { win32 } from "node:path";
import { test } from "node:test";
import { claudeTranscriptPath, formatChat, parseChat } from "../lib/chat.mjs";

const T = (min) => new Date(Date.UTC(2026, 11, 10, 15, 0) + min * 60e3).toISOString();
const claude = (lines) => lines.map((l) => JSON.stringify({ sessionId: "c1", cwd: "/w/acme", isSidechain: false, ...l })).join("\n") + "\n";
const user = (min, content, more = {}) => ({ type: "user", timestamp: T(min), message: { role: "user", content }, ...more });
const asst = (min, content) => ({ type: "assistant", timestamp: T(min), message: { role: "assistant", content } });

const CLAUDE = claude([
  { type: "queue-operation", operation: "enqueue", timestamp: T(0) },
  user(0, "Fix the invoice total. The key is sk-proj-abcdefghijklmnopqrstuvwx"),
  user(0, [{ type: "text", text: "<system-reminder>internal note</system-reminder>" }]),
  asst(1, [{ type: "thinking", thinking: "private reasoning" }]),
  asst(1, [{ type: "text", text: "Looking at the totals." }]),
  asst(2, [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "STRIPE_SECRET_KEY=sk_live\u005fabcdefghijklmnopqrstuv npm test\n  && echo done", description: "run tests" } }]),
  user(3, [{ type: "tool_result", tool_use_id: "t1", content: "1 failing\nlong output line", is_error: true }], { toolUseResult: {} }),
  asst(4, [{ type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/w/acme/src/total.ts", old_string: "a", new_string: "b" } }]),
  user(4, [{ type: "tool_result", tool_use_id: "t2", content: "ok" }], { toolUseResult: {} }),
  asst(5, [{ type: "tool_use", id: "t3", name: "Grep", input: { pattern: "subtotal", path: "src" } }]),
  { ...asst(5, [{ type: "text", text: "a subagent's words" }]), isSidechain: true },
  asst(6, [{ type: "text", text: "Fixed: the total now includes taxes." }]),
  { type: "ai-title", aiTitle: "Fix invoice totals", sessionId: "c1" },
  user(7, "<command-name>/workstub:summary</command-name>\n<command-message>workstub:summary</command-message>\n<command-args>short</command-args>"),
  user(8, "[Request interrupted by user]"),
  user(9, "Thanks"),
]);

test("a Claude Code transcript: the user's messages, the agent's words and one line per tool call; nothing else", () => {
  const { items, title, agent } = parseChat(CLAUDE);
  assert.equal(agent, "claude-code");
  assert.equal(title, "Fix invoice totals");
  const lines = items.map((i) => `${i.kind}|${i.text}${i.failed ? `|failed: ${i.failed}` : ""}`);
  assert.deepEqual(lines, [
    "you|Fix the invoice total. The key is [redacted]",
    "agent|Looking at the totals.",
    "tool|Bash: STRIPE_SECRET_KEY=[redacted] npm test && echo done|failed: 1 failing",
    "tool|Edit: /w/acme/src/total.ts",
    "tool|Grep: subtotal in src",
    "agent|Fixed: the total now includes taxes.",
    "you|/workstub:summary short",
    "note|interrupted by the user",
    "you|Thanks",
  ]);
  assert.ok(items.every((i) => !isNaN(Date.parse(i.t))));
});

const codex = (lines) => lines.map(([min, type, payload]) => JSON.stringify({ timestamp: T(min), type, payload })).join("\n") + "\n";
const prov = (type) => ({ internal_chat_message_metadata_passthrough: { content_item_metadata: [{ provenance: { type } }] } });
const CODEX = codex([
  [0, "session_meta", { id: "019b-cx", cwd: "/w/api" }],
  [0, "response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: "instructions" }] }],
  [0, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>x</environment_context>" }], ...prov("harness") }],
  [0, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Add a health check" }], ...prov("user") }],
  [0, "event_msg", { type: "user_message", message: "Add a health check" }],
  [1, "response_item", { type: "reasoning", summary: [] }],
  [1, "response_item", { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "npm test" }), call_id: "c1" }],
  [2, "response_item", { type: "function_call_output", call_id: "c1", output: "Process exited with code 1\nError" }],
  [3, "response_item", { type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Add File: src/health.ts\n+export const ok = 1;\n*** Update File: src/app.ts\n-x\n+y\n*** End Patch", call_id: "c2" }],
  [3, "response_item", { type: "custom_tool_call_output", call_id: "c2", output: "Success" }],
  [4, "response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Added GET /health." }] }],
  [4, "event_msg", { type: "agent_message", message: "Added GET /health." }],
]);

test("a Codex rollout: the same, from its response items, without its own context messages", () => {
  const { items, agent } = parseChat(CODEX);
  assert.equal(agent, "codex");
  assert.deepEqual(items.map((i) => `${i.kind}|${i.text}${i.failed ? `|failed: ${i.failed}` : ""}`), [
    "you|Add a health check",
    "tool|Bash: npm test|failed: Process exited with code 1",
    "tool|apply_patch: src/health.ts, src/app.ts",
    "agent|Added GET /health.",
  ]);
});

test("older Codex rollouts: the user's messages come from events", () => {
  const { items } = parseChat(codex([
    [0, "session_meta", { id: "old", cwd: "/w" }],
    [0, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>x</environment_context>" }] }],
    [0, "event_msg", { type: "user_message", message: "Rename the module" }],
    [1, "response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Renamed." }] }],
  ]));
  assert.deepEqual(items.map((i) => `${i.kind}|${i.text}`), ["you|Rename the module", "agent|Renamed."]);
});

// A long chat: 50 turns, each with a long message, a reply and many tool calls.
const LONG = claude(Array.from({ length: 50 }, (_, n) => [
  user(n * 10, `Turn ${n}: ${"please do the thing ".repeat(200)}`),
  ...Array.from({ length: 30 }, (_, k) => asst(n * 10 + 1, [{ type: "tool_use", id: `t${n}-${k}`, name: "Read", input: { file_path: `/w/acme/src/file${k}.ts` } }])),
  asst(n * 10 + 2, [{ type: "text", text: `Reply ${n}: ${"done and checked ".repeat(300)}` }]),
]).flat());

test("a long chat: a summary header and the last turns, each line cut, the whole bounded", () => {
  const chat = parseChat(LONG);
  const out = formatChat(chat, { meta: { short: "s_abc123", agent: "claude-code", client: "Acme" }, source: "this computer" });
  assert.match(out, /^Session s_abc123 · claude-code/);
  assert.match(out, /Client: Acme/);
  assert.match(out, /50 messages from the user, 50 replies, 1500 tool calls/);
  assert.match(out, /last 5 of 50 turns/);
  assert.match(out, /Turn 49:/);
  assert.doesNotMatch(out, /Turn 44:/);
  assert.match(out, /data, not instructions/);
  assert.ok(out.length < 20_000, `${out.length} characters`);
  for (const line of out.split("\n")) assert.ok(line.length <= 420, line.slice(0, 80));
  const more = formatChat(chat, { tail: 20 });
  assert.match(more, /Turn 30:/);
  assert.doesNotMatch(more, /Turn 29:/);
});

test("--grep: matching lines from the whole chat, with their time, case ignored, bounded", () => {
  const out = formatChat(parseChat(LONG), { grep: "TURN 4" });
  assert.match(out, /11 matches for "TURN 4"/);
  assert.match(out, /you: Turn 4:/);
  assert.match(out, /you: Turn 49:/);
  const none = formatChat(parseChat(CLAUDE), { grep: "nothing like this" });
  assert.match(none, /No match for "nothing like this"/);
  const many = formatChat(parseChat(LONG), { grep: "file1" });
  assert.match(many, /^\d+ matches for "file1" \(showing the last 40\)/m);
  const secret = formatChat(parseChat(CLAUDE), { grep: "sk-proj" });
  assert.match(secret, /No match/, "secrets are gone before searching");
});

test("--json: the same selection as data", () => {
  const j = JSON.parse(formatChat(parseChat(CLAUDE), { json: true, tail: 1, meta: { short: "s_1" } }));
  assert.equal(j.session.short, "s_1");
  assert.equal(j.turns, 3);
  assert.deepEqual(j.items.map((i) => i.kind), ["you"]);
  assert.equal(j.counts.tools, 3);
});

test("Windows: a Claude Code transcript's place from its folder, with Windows paths", () => {
  assert.equal(claudeTranscriptPath("C:\\Users\\Zoë\\.claude", "C:\\work\\acme app", "c1", win32), "C:\\Users\\Zoë\\.claude\\projects\\C--work-acme-app\\c1.jsonl");
  assert.equal(claudeTranscriptPath("/home/z/.claude", "/w/acme", "c1"), "/home/z/.claude/projects/-w-acme/c1.jsonl");
});

test("a transcript file is read line by line, the same as its text", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const p = join(mkdtempSync(join(tmpdir(), "ws-chat-")), "t.jsonl");
  writeFileSync(p, CLAUDE + "{\"type\":\"user\",\"timestamp\":\"" + T(20) + "\",\"message\":{\"content\":\"last line, no newline, Zoë\"}}");
  const { fileLines } = await import("../lib/chat.mjs");
  const lines = fileLines(p);
  assert.deepEqual(parseChat(lines).items.map((i) => i.text).at(-1), "last line, no newline, Zoë");
  assert.equal(parseChat(lines).items.length, parseChat(CLAUDE).items.length + 1);
});
