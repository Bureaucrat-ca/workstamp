// workstub task: the agent names the task it starts, in one line for the client (the recorder's
// session-start note asks it to). The line goes through the recorder (hooks/record.sh, or
// record.ps1 on Windows), the one place that decides what is kept: it strips secrets and appends
// the event to the session's record under the record's lock, on its hash chain.
//
// Which session: the agent's own id, which it puts in the environment of the commands it runs
// (Claude Code: CLAUDE_CODE_SESSION_ID; Codex: CODEX_THREAD_ID), when this computer has its
// record; else the session still open (no SessionEnd) whose folder is the one the command runs
// in, or holds it, that wrote last. lib/deliver.mjs: taskStretches turns the events into tasks.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { sameFolder, sessions } from "./sessions.mjs";
import { readLines } from "./store.mjs";
import { hooksDir } from "./import.mjs";
import { descriptionProblem } from "./describe.mjs";

export class TaskError extends Error {}
const safe = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120);
const IDS = [["claude-code", "CLAUDE_CODE_SESSION_ID"], ["codex", "CODEX_THREAD_ID"], ["codex", "CODEX_SESSION_ID"]];
const inside = (dir, cwd, win) => sameFolder(dir, cwd, win) || (!!cwd && !!dir && (dir.startsWith(cwd.replace(/[\\/]+$/, "") + "/") || (win && dir.toLowerCase().startsWith(cwd.replace(/[\\/]+$/, "").toLowerCase() + "\\"))));

export function currentSession({ env = process.env, cwd = env.WORKSTUB_CWD || process.cwd(), list = sessions(), win = process.platform === "win32" } = {}) {
  for (const [agent, name] of IDS) {
    if (!env[name]) continue;
    const s = list.find((x) => x.id === `${agent}-${safe(env[name])}`);
    if (s) return s;
  }
  const open = list.filter((s) => s.kinds.at(-1) !== "end" && inside(cwd, s.cwd, win));
  return open.sort((a, b) => a.end.localeCompare(b.end)).at(-1) ?? null;
}

// Appends the task (update: a better line for the current one). -> the session it went to.
export function recordTask(text, { update = false, env = process.env, ...opts } = {}) {
  const line = String(text ?? "").trim();
  const why = descriptionProblem(line);
  if (why) throw new TaskError(`not recorded: ${why}. One line, at most 100 characters, saying what the task is for the client.`);
  const s = currentSession({ env, ...opts });
  if (!s) throw new TaskError("no session is recording in this folder.");
  const payload = JSON.stringify({ session_id: s.session, hook_event_name: "WorkstubTask", task: line, ...(update ? { update: "1" } : {}) });
  const win = process.platform === "win32";
  const [cmd, args] = win
    ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(hooksDir(env), "record.ps1"), s.agent]]
    : ["sh", [join(hooksDir(env), "record.sh"), s.agent]];
  const r = spawnSync(cmd, args, { input: payload, env, encoding: "utf8", timeout: 60_000 });
  // The recorder never fails loudly (it must not hold up an agent): the record says if it worked.
  const before = s.times.length;
  if (r.status !== 0 || !readLines(s.path).slice(before).some((e) => e.ev === "task")) throw new TaskError("the recorder didn't take the task line.");
  return s;
}
