// workstub import: work done before Workstub was installed, rebuilt from the transcripts the agents
// keep, as the same events the hooks would have recorded then.
//
//   Claude Code: <CLAUDE_CONFIG_DIR or ~/.claude>/projects/<folder>/<session>.jsonl, kept for
//     cleanupPeriodDays (30 by default). One JSON message per line, each with its time, session
//     and folder (cwd): user prompts, assistant messages with tool_use blocks, and user messages
//     with the tool_result blocks that answer them. Subagents write <session>/subagents/*.jsonl;
//     their tool calls run the session's PostToolUse hook, so they are the session's.
//   Codex: <CODEX_HOME or ~/.codex>/sessions/YYYY/MM/DD/rollout-<time>-<session>.jsonl, lines of
//     { timestamp, type, payload }: session_meta (id, cwd), turn_context (cwd), response_item
//     (user messages, function_call / custom_tool_call / local_shell_call and their *_output),
//     event_msg (task_complete ends a turn; user_message in older rollouts).
//
// Each event is made the hook's way: a hook payload rebuilt from the transcript goes through
// hooks/record.awk, the one place that decides what is kept, so imports keep exactly what live
// recording keeps (times, tools, files, programs run; never prompts, contents or output) with
// the same secret stripping. Then "src":"import" is added, so the record says the event was
// rebuilt later, and the session is written as its own hash chain like any other.
//
// What a transcript can't tell: when the agent was started again on the same session (a resume
// looks like the next prompt), and whether or why it ended. A session may still be going or never
// end: imported sessions have one start and no end. Once the hooks record a session they add what
// comes after; until then (never recorded live) a later import adds it, on the same chain.
import { spawn } from "node:child_process";
import { appendFileSync, closeSync, createReadStream, readFileSync, existsSync, openSync, readdirSync, statSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { availableParallelism, homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { GENESIS, allSessions, hashEvent, home, readLines, sessionFile } from "./store.mjs";
import { activeMs } from "./sessions.mjs";
import { isEmpty } from "./deliver.mjs";
import { partOf } from "./book.mjs";

export const AGENTS = ["claude-code", "codex"];
// A transcript written to in the last half hour may be a session still going (lib/describe.mjs
// waits that long before describing a session without an end).
export const RECENT_MS = 30 * 60e3;
// The plugin's hooks folder. The release binary's own files are in bun's virtual folder
// (/$bunfs/..., or B:\~BUN\... on Windows: a drive letter anyone could map), which holds no
// hooks: the binary finds them next to the launcher that ran it (WORKSTUB_LAUNCHER, set by
// bin/workstub and bin/workstub.ps1). Run with node from the repository, they are beside it.
export class NoHooks extends Error {}
export function hooksDir(env = process.env, here = import.meta.url) {
  if (env.WORKSTUB_LAUNCHER) return join(dirname(dirname(env.WORKSTUB_LAUNCHER)), "hooks");
  if (here.startsWith("file:") && !/\$bunfs|~BUN/i.test(here)) return fileURLToPath(new URL("../hooks/", here));
  throw new NoHooks("workstub import runs through the plugin's launcher (bin/workstub, or bin\\workstub.ps1 on Windows), which tells it where the recorder's hooks are.");
}
const AWK = () => join(hooksDir(), "record.awk");
const PS1 = () => join(hooksDir(), "record.ps1");

const claudeDir = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
const codexDir = () => join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
const safe = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120);
const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const mtime = (f) => { try { return statSync(f).mtimeMs; } catch { return 0; } };
const list = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

// Every transcript on this computer: { agent, session, path, more (subagents), mtime }.
export function transcripts({ agent } = {}) {
  const out = [];
  if (!agent || agent === "claude-code") {
    for (const p of list(claudeDir())) {
      if (!p.isDirectory()) continue;
      const dir = join(claudeDir(), p.name);
      for (const f of list(dir)) {
        if (!f.isFile() || !f.name.endsWith(".jsonl")) continue;
        const session = f.name.slice(0, -6), path = join(dir, f.name);
        const sub = join(dir, session, "subagents");
        const more = existsSync(sub) ? readdirSync(sub, { recursive: true }).filter((x) => String(x).endsWith(".jsonl")).map((x) => join(sub, String(x))) : [];
        out.push({ agent: "claude-code", session, path, more, mtime: Math.max(mtime(path), ...more.map(mtime)) });
      }
    }
  }
  if (!agent || agent === "codex") {
    const root = codexDir();
    if (existsSync(root)) {
      for (const f of readdirSync(root, { recursive: true }).map(String).sort()) {
        const m = UUID.exec(f);
        if (!m || !basename(f).startsWith("rollout-")) continue;
        const path = join(root, f);
        out.push({ agent: "codex", session: m[1], path, more: [], mtime: mtime(path) });
      }
    }
  }
  return out;
}

const recorded = () => new Set(allSessions().map((p) => partOf(basename(p, ".jsonl"))));
const idOf = (t) => `${safe(t.agent)}-${safe(t.session)}`;

// Sessions not recorded yet: how many, for a hint at setup.
export function unrecorded() {
  const have = recorded();
  return transcripts().filter((t) => !have.has(idOf(t))).length;
}

// One writer per record at a time, the hooks' way (hooks/record.sh): a lock file created only if
// it isn't there; one left by a crash is taken over after a few seconds.
async function locked(path, fn) {
  const lock = path + ".lock";
  for (let tries = 0; ; tries++) {
    try { closeSync(openSync(lock, "wx")); break; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (tries > 40) { try { unlinkSync(lock); } catch {} tries = 0; continue; }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  try { return fn(); } finally { try { unlinkSync(lock); } catch {} }
}

async function* jsonLines(path, bad) {
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try { yield JSON.parse(line); } catch { bad.n++; }
  }
}

// The parts of a tool's input the hook looks at (record.awk: emit); the rest (contents, edits'
// text) is dropped before it, so nothing else could be kept even by mistake.
const LOOKED_AT = ["file_path", "path", "notebook_path", "filePath", "target_file", "command", "cmd", "patch", "input"];
function looked(input) {
  if (input == null || typeof input !== "object" || Array.isArray(input)) return typeof input === "string" ? input : {};
  const out = {};
  for (const k of LOOKED_AT) if (k in input) out[k] = input[k];
  if (Array.isArray(input.edits)) out.edits = input.edits.map((e) => ({ file_path: e?.file_path }));
  return out;
}

// --- Claude Code -------------------------------------------------------------------------------

const NOT_TYPED = /^\s*(\[Request interrupted|<(local-command-|command-name|command-message|command-args|bash-input|bash-stdout|bash-stderr|system-reminder|user-memory-input))/;
// A message that ran UserPromptSubmit: typed, queued or sent by the SDK, and the notices of
// background tasks that start a turn. Not tool results, local commands, or Claude Code's own notes.
function claudePrompt(o) {
  if (o.type !== "user" || o.isMeta || o.isCompactSummary || o.isSidechain || o.toolUseResult !== undefined) return false;
  const c = o.message?.content;
  let text = null;
  if (typeof c === "string") text = c;
  else if (Array.isArray(c)) {
    if (c.some((b) => b?.type === "tool_result")) return false;
    const t = c.find((b) => b?.type === "text");
    text = t ? String(t.text ?? "") : c.some((b) => b?.type === "image") ? "" : null;
  }
  return text != null && !NOT_TYPED.test(text);
}
const interrupted = (o) => o.type === "user" && (typeof o.message?.content === "string" ? o.message.content : o.message?.content?.find?.((b) => b?.type === "text")?.text || "").startsWith("[Request interrupted");

// Tool calls answered without error, from one transcript file: PostToolUse runs only for those.
function toolCalls(o, pending, cwd, push) {
  const c = o.message?.content;
  if (!Array.isArray(c)) return;
  if (o.type === "assistant") for (const b of c) if (b?.type === "tool_use" && b.id) pending.set(b.id, { name: b.name, input: b.input });
  if (o.type === "user") for (const b of c) {
    if (b?.type !== "tool_result" || !pending.has(b.tool_use_id)) continue;
    const call = pending.get(b.tool_use_id);
    pending.delete(b.tool_use_id);
    if (!b.is_error) push(o.timestamp, { hook_event_name: "PostToolUse", cwd, tool_name: call.name || "tool", tool_input: looked(call.input) });
  }
}

async function claudeHooks(t, bad) {
  const out = [];
  const push = (ts, p) => { const ms = Date.parse(ts); if (!isNaN(ms)) out.push({ ms, p }); };
  let first = Infinity, last = -Infinity, cwd, startCwd, messages = 0;
  let turn = { at: null, stopped: false, interrupted: false };
  const pending = new Map();
  const close = () => { if (turn.at != null && !turn.interrupted) push(new Date(turn.at).toISOString(), { hook_event_name: "Stop", cwd }); };
  for await (const o of jsonLines(t.path, bad)) {
    if (!o || typeof o !== "object" || (o.sessionId && o.sessionId !== t.session)) continue;
    const ms = Date.parse(o.timestamp);
    if (isNaN(ms)) continue;
    first = Math.min(first, ms); last = Math.max(last, ms);
    if (typeof o.cwd === "string" && o.cwd) { cwd = o.cwd; startCwd ??= o.cwd; }
    if (o.type === "user" || o.type === "assistant") messages++;
    if (o.type === "system" && o.subtype === "compact_boundary") push(o.timestamp, { hook_event_name: "SessionStart", cwd, source: "compact" });
    if (claudePrompt(o)) { close(); turn = { at: null, interrupted: false }; push(o.timestamp, { hook_event_name: "UserPromptSubmit", cwd }); continue; }
    if (interrupted(o)) turn.interrupted = true;
    if (o.type === "assistant" && !o.isSidechain) turn.at = Math.max(turn.at ?? -Infinity, ms);
    toolCalls(o, pending, cwd, push);
  }
  close();
  if (!messages) return null;
  for (const f of t.more) {
    const sub = new Map();
    let subCwd = cwd;
    for await (const o of jsonLines(f, { n: 0 })) {
      if (!o || isNaN(Date.parse(o.timestamp))) continue;
      if (typeof o.cwd === "string" && o.cwd) subCwd = o.cwd;
      toolCalls(o, sub, subCwd, push);
      last = Math.max(last, Date.parse(o.timestamp));
    }
  }
  return { first, last, cwd: startCwd, hooks: out };
}

// --- Codex -------------------------------------------------------------------------------------

const SHELLS = new Set(["exec_command", "shell", "shell_command", "local_shell", "container.exec", "unified_exec"]);
const HEREDOC = /^\s*apply_patch\s+<<-?\s*['"]?(\w+)['"]?\n([\s\S]*?)\n\s*\1\s*$/;
const parseArgs = (a) => { if (typeof a !== "string") return a; try { return JSON.parse(a); } catch { return a; } };

// The hook's tool name and input for a Codex tool call: shell commands are "Bash" with the
// command line; apply_patch, also when run through the shell, gets the patch as its command.
export function codexTool(name, args) {
  if (SHELLS.has(name)) {
    let cmd = args?.cmd ?? args?.command ?? (Array.isArray(args) ? args : "");
    if (Array.isArray(cmd)) {
      if (cmd[0] === "apply_patch" && typeof cmd[1] === "string") return ["apply_patch", { command: cmd[1] }];
      cmd = cmd.length === 3 && /(^|\/)(ba|z|da|k)?sh$/.test(cmd[0]) && /^-l?c$/.test(cmd[1]) ? cmd[2] : cmd.join(" ");
    }
    cmd = String(cmd);
    const h = HEREDOC.exec(cmd);
    return h ? ["apply_patch", { command: h[2] }] : ["Bash", { command: cmd }];
  }
  if (name === "apply_patch") return ["apply_patch", { command: typeof args === "string" ? args : String(args?.input ?? args?.patch ?? "") }];
  return [name || "tool", looked(args)];
}

const CONTEXT = /^\s*(<environment_context|<user_instructions|<INSTRUCTIONS|# AGENTS\.md|<turn_aborted|<user_shell_command|<subagent_notification|<skill)/;
export function codexUserText(p) {
  const meta = p.internal_chat_message_metadata_passthrough?.content_item_metadata;
  if (Array.isArray(meta) && meta.length) return meta.some((m) => m?.provenance?.type === "user");
  const text = (Array.isArray(p.content) ? p.content : []).map((c) => c?.text || "").join("");
  return !CONTEXT.test(text);
}

async function codexHooks(t, bad) {
  const out = [];
  const push = (ts, p) => { const ms = Date.parse(ts); if (!isNaN(ms)) out.push({ ms, p }); };
  let first = Infinity, last = -Infinity, cwd, startCwd, session, messages = 0;
  const pending = new Map(), userEvents = [], userItems = [];
  for await (const o of jsonLines(t.path, bad)) {
    const ms = Date.parse(o?.timestamp);
    if (isNaN(ms)) continue;
    const p = o.payload || {};
    first = Math.min(first, ms); last = Math.max(last, ms);
    if (o.type === "session_meta") { session ??= p.id || p.session_id; if (p.cwd) { cwd = p.cwd; startCwd ??= p.cwd; } continue; }
    if (o.type === "turn_context" && p.cwd) { cwd = p.cwd; startCwd ??= p.cwd; continue; }
    if (o.type === "event_msg") {
      if (p.type === "user_message") userEvents.push({ ts: o.timestamp, cwd });
      if (p.type === "task_complete" || p.type === "turn_complete") push(o.timestamp, { hook_event_name: "Stop", cwd });
      continue;
    }
    if (o.type !== "response_item") continue;
    if (p.type === "message" && p.role === "user") { if (codexUserText(p)) userItems.push({ ts: o.timestamp, cwd }); continue; }
    if (p.type === "message" && p.role === "assistant") messages++;
    if (["function_call", "custom_tool_call", "local_shell_call"].includes(p.type) && p.call_id) {
      const args = p.type === "local_shell_call" ? p.action?.command : parseArgs(p.type === "custom_tool_call" ? p.input : p.arguments);
      pending.set(p.call_id, codexTool(p.type === "local_shell_call" ? "local_shell" : p.name, args));
      messages++;
    }
    if (["function_call_output", "custom_tool_call_output"].includes(p.type) && pending.has(p.call_id)) {
      const [name, input] = pending.get(p.call_id);
      pending.delete(p.call_id);
      push(o.timestamp, { hook_event_name: "PostToolUse", cwd, tool_name: name, tool_input: input });
    }
  }
  // Older rollouts log each prompt as an event; newer ones as a user message with its provenance.
  for (const u of userEvents.length ? userEvents : userItems) push(u.ts, { hook_event_name: "UserPromptSubmit", cwd: u.cwd });
  if (!messages && !(userEvents.length || userItems.length)) return null;
  if (session && session !== t.session) t.session = session;
  return { first, last, cwd: startCwd, hooks: out };
}

// --- Events ------------------------------------------------------------------------------------

// The computer's UTC offset at a time, like `date +%z` gives the hook then: -0500.
export const offsetAt = (ms) => { const m = -new Date(ms).getTimezoneOffset(), a = Math.abs(m); return `${m < 0 ? "-" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}${String(a % 60).padStart(2, "0")}`; };

// Hook payloads through record.awk, as hooks/record.sh runs it: the event kept for each, or null.
// One sh per worker runs awk once per payload (forking from sh costs far less than from node):
// it reads the time, the UTC offset and the payload (one line of JSON) and prints what awk
// prints, then a separator.
const LOOP = 'while IFS= read -r now && IFS= read -r zone && IFS= read -r payload; do printf \'%s\\n\' "$payload" | LC_ALL=C awk -v agent="$1" -v now="$now" -v zone="$zone" -f "$2" 2>/dev/null; printf \'\\036\\n\'; done';
// On Windows without sh, hooks/record.ps1 -Emit does the same in one PowerShell (the golden tests
// hold it to record.awk's bytes).
export const hookCommand = (agent, win = process.platform === "win32", powershell = "powershell.exe") => win
  ? [powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", PS1(), "-Emit", agent]]
  : ["sh", ["-c", LOOP, "sh", agent, AWK()]];
export function viaHook(agent, items, [cmd, args] = hookCommand(agent)) {
  if (!items.length) return Promise.resolve([]);
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => resolve(items.map(() => null)));
    p.on("close", () => {
      const blocks = out.split("\x1e\n");
      resolve(items.map((_, i) => { const line = (blocks[i] || "").split("\n")[1]; try { return line ? JSON.parse(line) : null; } catch { return null; } }));
    });
    p.stdin.on("error", () => {});
    p.stdin.end(items.map((h) => `${new Date(h.ms).toISOString()}\n${h.z ?? offsetAt(h.ms)}\n${JSON.stringify(h.p)}\n`).join(""));
  });
}

// Many payloads over a few workers, results in order.
async function viaHooks(agent, items, workers) {
  const size = Math.max(50, Math.ceil(items.length / workers));
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return (await Promise.all(chunks.map((c) => viaHook(agent, c)))).flat();
}

// A transcript's session as hook payloads in time order: [{ ms, p }], start first and end last.
async function rebuild(t) {
  const bad = { n: 0 };
  const r = await (t.agent === "codex" ? codexHooks : claudeHooks)(t, bad);
  if (!r) return bad.n ? { error: "no readable lines" } : { empty: true };
  const base = { session_id: t.session, transcript_path: t.path };
  const hooks = r.hooks.filter((h) => h.ms >= r.first && h.ms <= r.last).sort((a, b) => a.ms - b.ms);
  return {
    first: r.first, last: r.last, cwd: r.cwd, badLines: bad.n,
    start: { ms: r.first, p: { ...base, hook_event_name: "SessionStart", cwd: r.cwd, source: "startup" } },
    hooks: hooks.map((h) => ({ ms: h.ms, p: { ...base, ...h.p } })),
  };
}

// A session's records: the one the hooks write (<id>.jsonl, which an import may have started),
// and imported parts (<id>.import-N.jsonl) holding what the transcript had that the record didn't.
function recordGroups() {
  const out = new Map();
  for (const p of allSessions()) {
    const id = basename(p, ".jsonl"), base = partOf(id);
    if (!out.has(base)) out.set(base, []);
    out.get(base).push({ id, path: p });
  }
  return out;
}

// A transcript event is the record's when the record has an event of the same kind within this
// long of it (a hook runs right after the line it reports is written), each matched once.
const MATCH_MS = 30e3;
// Events this recent may still be on their way to the record (a hook runs after its line is
// written): left for the next import, so one never races the recorder.
export const SETTLE_MS = 2 * 60e3;
// A record whose last event is this close to its transcript's last write is being kept by the
// hooks: once compared in full, its transcript isn't read again until the record falls behind.
const LIVE_MS = 10 * 60e3;
const liveAt = (group) => Math.max(0, ...group.flatMap((g) => readLines(g.path).filter((e) => e.src !== "import").map((e) => Date.parse(e.t))));
const KIND = { SessionStart: "start", UserPromptSubmit: "prompt", PostToolUse: "tool", Stop: "stop", SubagentStop: "stop" };
function notRecorded(hooks, lines) {
  const pool = {};
  for (const e of lines) (pool[e.ev] ||= []).push(Date.parse(e.t));
  return hooks.filter((h) => {
    const list = pool[KIND[h.p.hook_event_name]] || [];
    const i = list.findIndex((ms) => Math.abs(ms - h.ms) <= MATCH_MS);
    if (i < 0) return true;
    list.splice(i, 1);
    return false;
  });
}

// Transcripts already compared with their records, by path: their size and time then. One that
// hasn't changed since has nothing new.
const seenFile = () => join(home(), "import-seen.json");
const readSeen = () => { try { return JSON.parse(readFileSync(seenFile(), "utf8")); } catch { return {}; } };
const stamp = (t) => { let size = 0; for (const f of [t.path, ...t.more]) { try { size += statSync(f).size; } catch {} } return `${t.mtime}:${size}`; };

const chain = (events, prev) => events.map((e) => { const h = hashEvent(prev, e); const line = JSON.stringify({ ...e, prev, h }); prev = h; return line; }).join("\n") + "\n";
const summary = (id, t, cwd, events, start = events[0].t) => {
  const files = new Set(events.flatMap((e) => e.files || []));
  return { id, agent: t.agent, session: t.session, cwd, start, end: events.at(-1).t, active: activeMs(events), tools: events.filter((e) => e.ev === "tool").length, files: files.size };
};

// Finds sessions and records every event their transcripts have that no record of theirs does:
// sessions never recorded, the part before the recorder started (installed during the session),
// while its hooks were down, and sessions still going or that never ended. The records the hooks
// keep are never changed. dryRun: only says what it would do.
//   { imported: [{ id, agent, session, cwd, start, end, active, tools, files }],
//     skipped: { recorded, before, empty }, failed: [{ path, why }] }
export async function importSessions({ since, agent, dryRun = false, now = Date.now(), progress = () => {} } = {}) {
  hooksDir(); // fails now, not after reading every transcript
  const groups = recordGroups(), seen = readSeen();
  const skipped = { recorded: 0, before: 0, empty: 0 }, failed = [], todo = [];
  for (const t of transcripts({ agent })) {
    const group = groups.get(idOf(t));
    if (group && (seen[t.path] === stamp(t) || (t.path in seen && liveAt(group) >= t.mtime - LIVE_MS))) skipped.recorded++;
    else if (!group && since && new Date(t.mtime).toISOString() < since) skipped.before++;
    else todo.push({ t, group });
  }
  const imported = [], done = {};
  const width = Math.max(2, availableParallelism());
  for (const [i, { t, group }] of todo.entries()) {
    progress(i, todo.length);
    let r;
    try { r = await rebuild(t); } catch (e) { r = { error: e.message }; }
    if (r.error) { failed.push({ path: t.path, why: r.error }); continue; }
    if (r.empty) { group ? skipped.recorded++ : skipped.empty++; done[t.path] = stamp(t); continue; }
    const id = idOf(t);
    if (!group) {
      if (since && new Date(r.last).toISOString() < since) { skipped.before++; continue; }
      if (groups.has(id)) { skipped.recorded++; continue; } // a Codex rollout named for another id
      const events = (await viaHooks(t.agent, [r.start, ...r.hooks], width)).filter(Boolean).map((e) => ({ ...e, src: "import" }));
      if (!events.length) { failed.push({ path: t.path, why: "no events" }); continue; }
      if (isEmpty({ prompts: events.filter((e) => e.ev === "prompt").length, tools: events.filter((e) => e.ev === "tool").length })) { skipped.empty++; continue; }
      if (!dryRun) {
        const path = sessionFile(t.agent, t.session, events[0].t);
        mkdirSync(dirname(path), { recursive: true });
        try { writeFileSync(path, chain(events, GENESIS), { flag: "wx" }); } catch (e) { if (e.code === "EEXIST") { skipped.recorded++; continue; } throw e; }
        done[t.path] = stamp(t);
      }
      groups.set(id, [{ id, path: null }]);
      imported.push(summary(id, t, r.cwd, events));
      continue;
    }
    // Recorded: what the transcript has that none of the session's records do.
    const records = group.map((g) => ({ ...g, lines: readLines(g.path) }));
    let missing = notRecorded(r.hooks, records.flatMap((g) => g.lines));
    if (since) missing = missing.filter((h) => new Date(h.ms).toISOString() >= since);
    const settled = missing.filter((h) => now - h.ms >= SETTLE_MS);
    const later = settled.length < missing.length; // not marked seen: the next import looks again
    missing = settled;
    const events = missing.length ? (await viaHooks(t.agent, missing, width)).filter(Boolean).map((e) => ({ ...e, src: "import" })) : [];
    if (!events.some((e) => e.ev === "prompt" || e.ev === "tool")) { skipped.recorded++; if (!dryRun && !later) done[t.path] = stamp(t); continue; }
    // A record only imported so far whose last event is before these goes on (a session still
    // going, imported again); else they are a new imported part.
    const open = records.filter((g) => g.lines.length && g.lines.every((e) => e.src === "import")).sort((a, b) => Date.parse(b.lines.at(-1).t) - Date.parse(a.lines.at(-1).t))[0];
    const target = open && Date.parse(events[0].t) > Date.parse(open.lines.at(-1).t) ? open : null;
    let partId = target?.id ?? id;
    if (!dryRun) {
      if (target) {
        const tail = target.lines.at(-1);
        const wrote = await locked(target.path, () => {
          if (readLines(target.path).at(-1)?.h !== tail.h) return false; // the hooks wrote meanwhile
          appendFileSync(target.path, chain(events, tail.h));
          return true;
        });
        if (!wrote) { skipped.recorded++; continue; }
      } else {
        const n = Math.max(0, ...records.map((g) => Number(/\.import-(\d+)$/.exec(g.id)?.[1] || 0))) + 1;
        partId = `${id}.import-${n}`;
        const [start] = (await viaHooks(t.agent, [{ ms: Date.parse(events[0].t), p: { ...r.start.p } }], width)).filter(Boolean);
        const path = join(dirname(sessionFile(t.agent, t.session, events[0].t)), `${partId}.jsonl`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, chain([{ ...start, src: "import" }, ...events], GENESIS), { flag: "wx" });
      }
      if (!later) done[t.path] = stamp(t);
    }
    imported.push(summary(partId, t, r.cwd, events));
  }
  if (!dryRun && Object.keys(done).length) {
    try { mkdirSync(home(), { recursive: true }); writeFileSync(seenFile(), JSON.stringify({ ...readSeen(), ...done })); } catch {}
  }
  return { imported, skipped, failed };
}

// Whether the helper already said import exists (status or login says so, once).
const hintFile = () => join(home(), ".import-hinted");
export function importHint() {
  if (existsSync(hintFile())) return null;
  const n = unrecorded();
  if (!n) return null;
  try { mkdirSync(home(), { recursive: true }); writeFileSync(hintFile(), new Date().toISOString() + "\n"); } catch {}
  return `Your coding agents have ${n} past session${n === 1 ? "" : "s"} from before Workstub. Ask your agent to import them (workstub import).`;
}
