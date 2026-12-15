// Records a realistic session at a chosen time, for tests and sample documents.
// Usage: WORKSTUB_HOME=... node tests/sample.mjs <id> <cwd> <start ISO> <minutes> [file ...]
//
// Fast: a session's payloads go through hooks/record.awk in one sh (lib/import.mjs hookCommand,
// one awk per event) instead of one hooks/record.sh per event (~10 processes each), and each line
// is chained here the way record.sh does: the awk line plus ,"prev":...,"h":sha256(prev + line).
// tests/recorder.test.mjs holds it to the bytes record.sh writes. The recorder's own behavior
// (locks, asking for the client, background sync) is tested there and in recorder-golden.
import { home as workstubHome } from "../lib/home.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hookCommand } from "../lib/import.mjs";

// The computer's UTC offset at that moment, like `date +%z` gives the hook: -0500.
export const offsetAt = (ms) => { const m = -new Date(ms).getTimezoneOffset(), a = Math.abs(m); return `${m < 0 ? "-" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}${String(a % 60).padStart(2, "0")}`; };

const GENESIS = "0".repeat(64);
const sha = (s) => createHash("sha256").update(s).digest("hex");

// Appends hook payloads [{ ms, p, zone }] to their sessions' records as hooks/record.sh would.
export function recordPayloads(agent, items) {
  const [cmd, args] = hookCommand(agent);
  const input = items.map(({ ms, p, zone }) => `${new Date(ms).toISOString()}\n${zone}\n${JSON.stringify(p)}\n`).join("");
  const r = spawnSync(cmd, args, { input, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`record.awk: ${r.stderr || r.error}`);
  const blocks = r.stdout.replaceAll("\r\n", "\n").split("\x1e\n");
  const home = workstubHome();
  items.forEach((item, i) => {
    const [name, event] = (blocks[i] || "").split("\n");
    if (!name || !event) return;
    // A session stays in the month it started (the last existing match, like record.sh's glob).
    const records = join(home, "records");
    let file = (existsSync(records) ? readdirSync(records).sort() : []).map((m) => join(records, m, name)).filter(existsSync).at(-1);
    if (!file) { file = join(records, new Date(item.ms).toISOString().slice(0, 7), name); mkdirSync(join(file, ".."), { recursive: true }); }
    const last = existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n").at(-1) : "";
    const prev = /"h":"([0-9a-f]{64})"/.exec(last)?.[1] || GENESIS;
    appendFileSync(file, `${event.slice(0, -1)},"prev":"${prev}","h":"${sha(prev + event)}"}\n`);
  });
}

// The payloads of a session, as the agent's hooks would send them: [{ ms, p, zone }].
// zone: false records like versions before the offset was kept.
export function samplePayloads({ id, cwd, start, minutes, files = [], every = 4, zone = true }) {
  const t0 = Date.parse(start);
  const out = [];
  const add = (p, m) => { const ms = t0 + m * 60e3; out.push({ ms, p, zone: zone ? offsetAt(ms) : "none" }); };
  add({ session_id: id, cwd, hook_event_name: "SessionStart" }, 0);
  let i = 0;
  for (let m = every; m < minutes; m += every, i++) {
    const file = files.length ? files[i % files.length] : undefined;
    add(file ? { session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: file } } : { session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" } }, m);
  }
  add({ session_id: id, cwd, hook_event_name: "SessionEnd" }, minutes);
  return out;
}

// A recorded session is described, as the agent would have (an invoice waits for descriptions:
// lib/invoiced.mjs undescribedLines), unless summary is false: for every day it has.
export function describeSample(agent, id, summary = `Worked on ${id}`) {
  if (summary === false) return;
  const dir = join(workstubHome(), "summaries");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${agent}-${id}.md`), `${summary}\n`);
  writeFileSync(join(dir, `${agent}-${id}.through`), "9999-12-31\n");
}

export function recordSession({ agent = "claude-code", summary, ...session }) {
  describeSample(agent, session.id, summary);
  recordPayloads(agent, samplePayloads(session));
}

// Through the real hook, one hooks/record.sh per event, with everything it does besides writing
// (the background sync when signed in): what the black-box tests need from a recorded session.
export async function recordSessionViaHook({ agent = "claude-code", summary, ...session }) {
  describeSample(agent, session.id, summary);
  const { hook } = await import("./recorders.mjs");
  for (const { ms, p, zone } of samplePayloads(session)) hook(agent, p, { ...process.env, WORKSTUB_NOW: new Date(ms).toISOString(), WORKSTUB_OFFSET: zone });
}

if (process.argv[1]?.endsWith("sample.mjs")) {
  const [id, cwd, start, minutes, ...files] = process.argv.slice(2);
  const session = { id, cwd, start, minutes: Number(minutes), files, ...(process.env.WORKSTUB_SAMPLE_UNDESCRIBED === "1" ? { summary: false } : {}) };
  if (process.env.WORKSTUB_SAMPLE_VIA_HOOK === "1") await recordSessionViaHook(session);
  else recordSession(session);
}
