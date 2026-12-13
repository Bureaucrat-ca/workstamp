// Reading records back: sessions, active time, chain checks.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { GENESIS, allSessions, canonical, hashEvent, readLines } from "./store.mjs";

export const IDLE_MS = 10 * 60 * 1000;

// Active time: sum of gaps between consecutive events, skipping gaps longer than IDLE_MS.
// A session with one event counts as one minute.
export function activeMs(events) {
  const ts = events.map((e) => Date.parse(e.t)).sort((a, b) => a - b);
  if (ts.length < 2) return ts.length ? 60_000 : 0;
  let ms = 0;
  for (let i = 1; i < ts.length; i++) {
    const gap = ts[i] - ts[i - 1];
    if (gap <= IDLE_MS) ms += gap;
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

export function loadSession(path) {
  const lines = readLines(path);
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
    id: basename(path, ".jsonl"),
    agent: first.agent,
    session: first.session,
    cwd: lines.find((l) => l.cwd)?.cwd,
    transcript: lines.findLast((l) => l.transcript)?.transcript,
    start: first.t,
    end: lines[lines.length - 1].t,
    times: lines.map((l) => l.t),
    zones: lines.map((l) => l.z), // the computer's UTC offset at each event (-0500); older records have none
    active: activeMs(lines),
    prompts: lines.filter((l) => l.ev === "prompt").length,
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
