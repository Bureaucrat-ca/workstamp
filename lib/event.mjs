// Turns an agent's hook payload into the event we store. This is the only place that decides
// what is kept: times, event kind, tool name, paths touched, and the command's program names.
// Never prompts, file contents, tool output or full commands.
import { redact } from "./redact.mjs";

const KINDS = {
  SessionStart: "start", UserPromptSubmit: "prompt", PreToolUse: null, PostToolUse: "tool",
  Stop: "stop", SubagentStop: "stop", SessionEnd: "end", Notification: null, PreCompact: null,
};

const PATH_KEYS = ["file_path", "path", "notebook_path", "filePath", "target_file"];

// Heredoc bodies are data, not commands: keep the "<<X" marker, drop the body.
// A heredoc's body (from the end of its line to the closing word) goes; the rest of the line stays.
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g;
const unquote = (command) => String(command).replace(HEREDOC, "<<$2$3").replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");

// "git commit -m x && npm test" -> ["git commit", "npm test"]
export function programs(command) {
  return unquote(command)
    .split(/&&|\|\||;|\||\n/)
    .map((part) => part.trim().split(/\s+/).filter((w) => !/^[A-Z_][A-Z0-9_]*=/.test(w)))
    .filter((words) => words.length && words[0])
    .map((words) => {
      const [p, sub] = words;
      const keepSub = sub && /^[a-z][a-z0-9:-]*$/.test(sub) && ["git", "npm", "pnpm", "yarn", "bun", "cargo", "go", "uv", "pip", "make", "docker", "kubectl", "gh", "npx", "deno", "dotnet", "mvn", "gradle", "rails", "python", "node"].includes(p.split("/").pop());
      return redact((keepSub ? `${p.split("/").pop()} ${sub}` : p.split("/").pop()).slice(0, 60));
    })
    .slice(0, 8);
}

// Files a shell command writes by redirection: "cat > m.py", "echo x >> log.txt".
export function redirects(command) {
  const out = [];
  for (const m of String(command).replace(HEREDOC, "<<$2$3").matchAll(/(?:^|[^0-9&<>])>>?\s*([^\s;&|<>'"]+)/g)) {
    if (!m[1].startsWith("/dev/") && !m[1].startsWith("&")) out.push(redact(m[1]).slice(0, 300));
  }
  return out;
}

function files(input) {
  if (!input || typeof input !== "object") return [];
  const out = [];
  for (const k of PATH_KEYS) if (typeof input[k] === "string") out.push(input[k]);
  if (Array.isArray(input.edits)) for (const e of input.edits) if (e?.file_path) out.push(e.file_path);
  return [...new Set(out.map((p) => redact(p).slice(0, 300)))];
}

// Codex sends apply_patch with the patch text; take the file names from its headers.
function patchFiles(text) {
  return [...String(text).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => redact(m[1].trim()).slice(0, 300));
}

export function toEvent(agent, payload, now = Date.now()) {
  const name = payload.hook_event_name || payload.hookEventName || payload.event;
  const ev = KINDS[name];
  if (!ev) return null;
  const session = payload.session_id || payload.sessionId || payload.conversation_id;
  if (!session) return null;
  const event = { t: new Date(now).toISOString(), agent, session: String(session), ev };
  if (payload.cwd) event.cwd = redact(String(payload.cwd));
  if (ev === "start" && payload.source) event.source = String(payload.source).slice(0, 20);
  if (ev === "end" && payload.reason) event.reason = String(payload.reason).slice(0, 40);
  if (ev === "tool") {
    const tool = String(payload.tool_name || payload.toolName || "tool").slice(0, 60);
    const input = payload.tool_input || payload.toolInput || {};
    event.tool = tool;
    const cmd = input.command ?? input.cmd;
    const cmdText = cmd ? (Array.isArray(cmd) ? cmd.join(" ") : String(cmd)) : "";
    const f = [...files(input), ...(typeof input === "string" ? patchFiles(input) : patchFiles(input.patch || input.input || "")), ...redirects(cmdText)];
    if (f.length) event.files = [...new Set(f)];
    if (cmdText) event.cmd = programs(cmdText);
  }
  return event;
}
