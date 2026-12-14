// Reading records back: sessions, active time, chain checks.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { GENESIS, allSessions, canonical, hashEvent, readLines } from "./store.mjs";

export const IDLE_MS = 10 * 60 * 1000;
export const BUSY_MS = 2 * 60 * 60 * 1000;

// Whether the gap between two events is work. The agent is busy from a prompt or a tool until
// its next tool or the end of its reply: such a gap counts up to BUSY_MS (a long build or test
// run fires its event only when it ends). Any other gap is the person's, and counts only up to
// IDLE_MS; that includes a turn the person interrupted (the next event is their own prompt).
// A task event (workstub task) is written while the agent runs a command: it counts as a tool call.
const asTool = (k) => (k === "task" ? "tool" : k);
export function countsGap(gap, from, to) {
  from = asTool(from); to = asTool(to);
  const busy = (from === "prompt" || from === "tool") && (to === "tool" || to === "stop");
  return gap <= (busy ? BUSY_MS : IDLE_MS);
}

// Active time: sum of the gaps between consecutive events that count (countsGap).
// A session with one event counts as one minute.
export function activeMs(events) {
  const ev = events.map((e) => ({ ms: Date.parse(e.t), kind: e.ev })).sort((a, b) => a.ms - b.ms);
  if (ev.length < 2) return ev.length ? 60_000 : 0;
  let ms = 0;
  for (let i = 1; i < ev.length; i++) {
    const gap = ev[i].ms - ev[i - 1].ms;
    if (countsGap(gap, ev[i - 1].kind, ev[i].kind)) ms += gap;
  }
  return Math.max(ms, 60_000);
}

export function verifyChain(lines) {
  let prev = GENESIS;
  for (let i = 0; i < lines.length; i++) {
    const { prev: p, h, ...event } = lines[i];
    if (p !== prev) return { ok: false, at: i, why: "link broken (a record was removed or reordered)" };
    if (hashEvent(prev, event) !== h) return { ok: false, at: i, why: "record changed after it was written" };
    prev = h;
  }
  return { ok: true, head: prev, count: lines.length };
}

export const loadSession = (path) => sessionOf(readLines(path), { path, id: basename(path, ".jsonl") });

// A session from its record's lines (read here, or decrypted from the account: path is then null).
export function sessionOf(lines, { path = null, id }) {
  if (!lines.length) return null;
  const first = lines[0];
  const files = new Set();
  const cmds = new Set();
  let tools = 0;
  for (const l of lines) {
    if (l.ev === "tool") tools++;
    for (const f of l.files || []) files.add(f);
    for (const c of l.cmd || []) cmds.add(c);
  }
  return {
    path,
    id,
    agent: first.agent,
    session: first.session,
    cwd: lines.find((l) => l.cwd)?.cwd,
    transcript: lines.findLast((l) => l.transcript)?.transcript,
    start: first.t,
    end: lines[lines.length - 1].t,
    times: lines.map((l) => l.t),
    kinds: lines.map((l) => l.ev),
    zones: lines.map((l) => l.z), // the computer's UTC offset at each event (-0500); older records have none
    active: activeMs(lines),
    prompts: lines.filter((l) => l.ev === "prompt").length,
    // The task lines, by event: [{ at (index in times), text, update }] (workstub task).
    tasks: lines.flatMap((l, at) => (l.ev === "task" ? [{ at, text: l.task || "", update: !!l.update }] : [])),
    tools,
    files: [...files],
    cmds: [...cmds],
    // Rebuilt later from the agent's transcript (workstub import), not recorded as it happened.
    imported: lines.some((l) => l.src === "import"),
    chain: verifyChain(lines),
  };
}

// fromMonth: read only the records of sessions that started that month or later (faster).
export function sessions({ since, until, fromMonth } = {}) {
  return allSessions({ fromMonth })
    .map(loadSession)
    .filter(Boolean)
    .filter((s) => (!since || s.end >= since) && (!until || s.start < until))
    .sort((a, b) => a.start.localeCompare(b.start));
}

// One hash over a set of session heads: what a report or invoice carries.
export function rootOf(list) {
  const leaves = list.map((s) => `${s.id}:${s.chain.head}`).sort();
  return createHash("sha256").update(canonical(leaves)).digest("hex");
}

// Where a session ran, without saying where: a short hash of its working folder. Sessions from the
// same folder share it, so a choice of client made for one can be offered for the next
// (lib/book.mjs: clientFor). hooks/record.sh and record.ps1 compute the same hash.
export const placeOf = (cwd) => (cwd ? createHash("sha256").update(cwd).digest("hex").slice(0, 16) : undefined);

// Whether two paths name the same folder. On Windows case and slashes don't matter, and Git Bash
// writes C:\work as /c/work (what $PWD gives a skill there), while agents record C:\work.
export function sameFolder(a, b, win = process.platform === "win32") {
  if (!a || !b) return false;
  if (a === b) return true;
  if (!win) return false;
  const norm = (p) => p.replace(/^\/(?:cygdrive\/)?([a-z])(?=\/|$)/i, "$1:").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

export const shortId = (s) => `s_${createHash("sha256").update(s.id).digest("hex").slice(0, 6)}`;
