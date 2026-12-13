// Records a realistic session at a chosen time, for tests and sample documents.
// Usage: WORKSTAMP_HOME=... node tests/sample.mjs <id> <cwd> <start ISO> <minutes> [file ...]
import { spawnSync } from "node:child_process";

const HOOK = new URL("../hooks/record.sh", import.meta.url).pathname;
// The computer's UTC offset at that moment, like `date +%z` gives the hook: -0500.
export const offsetAt = (ms) => { const m = -new Date(ms).getTimezoneOffset(), a = Math.abs(m); return `${m < 0 ? "-" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}${String(a % 60).padStart(2, "0")}`; };
// zone: false records like versions before the offset was kept.
let zoned = true;
const append = (agent, payload, ms) => spawnSync("sh", [HOOK, agent], { input: JSON.stringify(payload), env: { ...process.env, WORKSTAMP_NOW: new Date(ms).toISOString(), WORKSTAMP_OFFSET: zoned ? offsetAt(ms) : "none" } });

export function recordSession({ agent = "claude-code", id, cwd, start, minutes, files = [], every = 4, zone = true }) {
  zoned = zone;
  const t0 = Date.parse(start);
  const at = (m) => t0 + m * 60e3;
  append(agent, { session_id: id, cwd, hook_event_name: "SessionStart" }, at(0));
  let i = 0;
  for (let m = every; m < minutes; m += every, i++) {
    const file = files.length ? files[i % files.length] : undefined;
    append(agent, file ? { session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: file } } : { session_id: id, cwd, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" } }, at(m));
  }
  append(agent, { session_id: id, cwd, hook_event_name: "SessionEnd" }, at(minutes));
}

if (process.argv[1]?.endsWith("sample.mjs")) {
  const [id, cwd, start, minutes, ...files] = process.argv.slice(2);
  recordSession({ id, cwd, start, minutes: Number(minutes), files });
}
