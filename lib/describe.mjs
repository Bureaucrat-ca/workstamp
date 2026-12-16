// Descriptions for sessions nobody described (workstub describe, skills/describe). The user's own
// agent reads each session's chat on this computer, in short (lib/chat.mjs: briefChat), and writes
// one client-facing line, saved like the summary command's (summaries/<id>.md). Nothing leaves the
// computer but that line, which syncs like any summary. A session is to describe when it did
// work (billable or not: both are listed), has ended, and has neither a summary nor a description you wrote. With task lines
// (workstub task), only the work no task names is described, from the chat before the first task.
import { rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";
import { sessions, shortId } from "./sessions.mjs";
import { adjustments, daySummaryOf, saveDaySummary, saveSummary, summaryOf } from "./clients.mjs";
import { editOf, entriesIn } from "./book.mjs";
import { localBook } from "./book-local.mjs";
import { localDate, taskOf } from "./deliver.mjs";
import { RECENT_MS, transcripts } from "./import.mjs";
import { BRIEF, briefChat, claudeTranscriptPath, fileLines, parseChat } from "./chat.mjs";

export const BUDGET = BRIEF; // characters of chat per session (about 300 tokens)
export const BATCH = 10; // sessions per `workstub describe`
export const CLAIM_MS = 30 * 60e3; // a listed session is left to the agent that listed it
export const MAX_LENGTH = 100;

const claimsFile = () => join(home(), "describing.json");
// Present while a session can be described here: the recorder then asks the next session's agent
// to describe it (hooks/record.sh, record.ps1). Kept by `workstub describe --check`.
export const dueFile = () => join(home(), "describe-due");

const isFile = (p) => { try { return !!p && statSync(p).isFile(); } catch { return false; } };
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return localDate(x); };

// The agent's transcript of a session on this computer, without scanning every transcript.
const transcriptOf = (s) => (isFile(s.transcript) ? s.transcript : s.agent === "claude-code" && s.cwd && isFile(claudeTranscriptPath(claudeDir(), s.cwd, s.session)) ? claudeTranscriptPath(claudeDir(), s.cwd, s.session) : null);

// Days to describe, newest first: each session's work on a day that no task line names and no
// description describes, [{ id, date, ref (<short>@<date>, what the agent saves it by), short,
// agent, from, to, hours, client, imported, transcript }]. A day is ready once it is over, its last
// work is half an hour old, or the session ended: a session that never ends is described too.
// imported: only imported ones. chat: only those whose chat is on this computer. claimed: include
// days another agent listed in the last half hour. scan: look through every transcript for one
// whose record doesn't say where its transcript is.
export async function undescribed({ now = Date.now(), imported = false, chat = false, claimed = true, scan = true } = {}) {
  const claims = claimed ? {} : liveClaims(now);
  const list = sessions().filter((s) => s.chain.ok && s.tools > 0 && (!imported || s.imported));
  if (!list.length) return [];
  const byId = new Map(list.map((s) => [s.id, s]));
  const from = addDays(localDate(Date.parse(list.reduce((a, s) => (s.start < a ? s.start : a), list[0].start))), -1);
  const entries = await entriesIn(localBook(), { from, to: addDays(localDate(now), 1) });
  const today = localDate(now);
  // Only the work no task line names (workstub task): a task's entries carry its line.
  const firstTask = new Map();
  for (const e of entries) if (e.session && taskOf(e.key) && (!firstTask.has(e.session) || e.start < firstTask.get(e.session))) firstTask.set(e.session, e.start);
  let scanned = null; // every transcript, looked for once, only when a record doesn't say where its is
  const out = [];
  for (const e of entries) {
    const s = byId.get(e.session);
    if (!s || taskOf(e.key) || claims[e.key] || e.client === false || !(e.hours > 0) || e.description?.trim()) continue;
    if (!(e.date < today || now - Date.parse(e.end) >= RECENT_MS || s.kinds.at(-1) === "end")) continue;
    let transcript = transcriptOf(s);
    if (!transcript && chat && scan) { scanned ??= new Map(transcripts().map((t) => [`${t.agent}-${t.session}`, t.path])); transcript = scanned.get(s.id) ?? null; }
    if (chat && !transcript) continue;
    const short = shortId(s);
    out.push({ id: s.id, date: e.date, ref: `${short}@${e.date}`, short, agent: s.agent, from: e.date, to: e.date, hours: Math.round(e.hours * 100) / 100, client: e.client, imported: s.imported, transcript, start: e.start, end: e.end, ...(firstTask.has(s.id) ? { until: firstTask.get(s.id) } : {}) });
  }
  return out.sort((a, b) => b.end.localeCompare(a.end));
}

function liveClaims(now) {
  const all = readJson(claimsFile(), {});
  return Object.fromEntries(Object.entries(all).filter(([, at]) => now - Date.parse(at) < CLAIM_MS));
}
function claim(ids, now) {
  const all = liveClaims(now);
  for (const id of ids) all[id] = new Date(now).toISOString();
  writeJson(claimsFile(), all);
}
// keys: days saved; sessions: whole sessions saved (every day of theirs listed).
function release(keys, sessions = []) {
  const all = readJson(claimsFile(), {});
  for (const k of [...keys.filter(Boolean), ...Object.keys(all).filter((k) => sessions.includes(k.split("|")[0]))]) delete all[k];
  writeJson(claimsFile(), all);
}

// The next batch to describe, each with its chat in short, and claims it for half an hour so
// another agent doing the same takes other sessions. -> { total, sessions: [{ ...chat }], noChat }
export async function toDescribe({ now = Date.now(), imported = false, limit = BATCH, budget = BUDGET } = {}) {
  const open = await undescribed({ now, imported, claimed: false });
  const readable = await undescribed({ now, imported, claimed: false, chat: true });
  const batch = [];
  for (const s of readable) {
    if (batch.length >= limit) break;
    let text;
    // That day's part of the chat (a little either side of its work), and with tasks only what was
    // said before the first one: the rest is the tasks'.
    const lo = Date.parse(s.start) - 2 * 60e3, hi = Math.min(Date.parse(s.end) + 2 * 60e3, s.until ? Date.parse(s.until) : Infinity);
    try { const chat = parseChat(fileLines(s.transcript)); text = briefChat({ ...chat, items: chat.items.filter((i) => !i.t || (Date.parse(i.t) >= lo && Date.parse(i.t) < hi)) }, { budget }); } catch { continue; }
    if (!text) continue;
    const { transcript, until, start, end, ...rest } = s;
    batch.push({ ...rest, chat: text });
  }
  claim(batch.map((s) => `${s.id}|${s.date}`), now);
  return { total: readable.length, sessions: batch, noChat: open.length - readable.length };
}

// --- Saving them ---------------------------------------------------------------------------------

// Why a line can't describe a session for a client, or null: one line, short, no tool-call count,
// links, file paths, session ids or keys.
export function descriptionProblem(text) {
  const t = String(text ?? "").trim();
  if (!t) return "it's empty";
  if (/[\r\n]/.test(t)) return "it must be one line";
  if (t.length > MAX_LENGTH) return `it's over ${MAX_LENGTH} characters`;
  if (/\btool calls?\b/i.test(t)) return "it counts tool calls instead of saying what was done";
  if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(t)) return "it has a link";
  if (/(^|[\s(])(~\/|\/[\w.-]+\/|[A-Za-z]:\\)|[\w.-]+\/[\w.-]+\/[\w.-]+|\\[\w.-]+\\/.test(t)) return "it has a file path";
  if (/\bs_[0-9a-f]{6}\b|\b(claude-code|codex)-[\w-]{6,}/i.test(t)) return "it names a session id";
  if (/\b(sk|pk|rk|ghp|gho|ghs|xox[abp]|AKIA)[-_][\w-]{8,}|\bAKIA[0-9A-Z]{12,}|[A-Za-z0-9+/_=-]{32,}/.test(t)) return "it looks like it holds a key or token";
  return null;
}

// "<session> <description>" per line (the session by short or full id; a colon after it is fine).
export const parseDescriptions = (text) => String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
  const m = /^(\S+?):?\s+(.+)$/.exec(l);
  return m ? { ref: m[1], text: m[2].trim() } : { ref: l, text: "" };
});

// A ref is a listed day (<session>@<date>) or a whole session (its short or full id).
// -> [{ ref, short?, status: saved | kept (already described) | refused | unknown, why? }]
export function saveDescriptions(items) {
  const all = sessions(), edits = adjustments();
  const out = [];
  for (const { ref, text } of items) {
    const [, sref, date] = /^(.+?)(?:@(\d{4}-\d{2}-\d{2}))?$/.exec(ref) || [, ref];
    const s = all.find((x) => shortId(x) === sref || x.id === sref || x.session === sref);
    if (!s) { out.push({ ref, status: "unknown" }); continue; }
    const short = shortId(s);
    if (date ? dayDescribed(s, date, edits) : described(s, edits)) { out.push({ ref, short, status: "kept" }); continue; }
    const why = descriptionProblem(text);
    if (why) { out.push({ ref, short, status: "refused", why }); continue; }
    if (date) saveDaySummary(s.id, date, text); else saveSummary(s, text);
    out.push({ ref, short, status: "saved", key: date ? `${s.id}|${date}` : null, id: s.id });
  }
  release(out.filter((r) => r.id).map((r) => r.key), out.filter((r) => r.id && !r.key).map((r) => r.id));
  return out.map(({ key, ...r }) => r);
}
// A summary, or a description you wrote for any of its days (on the account or here), but not a
// task's: those describe their task.
const described = (s, edits) => !!summaryOf(s) || Object.entries(edits).some(([k, e]) => k.startsWith(`${s.id}|`) && !taskOf(k) && editOf(e).description);
const dayDescribed = (s, date, edits) => !!daySummaryOf(s)(date) || !!editOf(edits[`${s.id}|${date}`]).description;

// Keeps describe-due: the number of sessions that can be described here now (0 removes it).
export async function checkDue({ now = Date.now() } = {}) {
  const n = (await undescribed({ now, chat: true, claimed: false, scan: false })).length;
  if (n) writeFileSync(dueFile(), `${n}\n`);
  else rmSync(dueFile(), { force: true });
  return n;
}
