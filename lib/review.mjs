// Reading past sessions back, for the agent to check what was done (workstub sessions, session,
// chat). From this computer first: its records and the agents' transcripts, offline. Else from the
// account: its entries (readable there), its record and its kept chat (encrypted with the key of
// the computer that recorded it, decrypted here when that is this one). Another computer's
// session shows its entries only. Decrypted content is only printed, never sent anywhere.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { countsGap, placeOf, sameFolder, sessionOf, sessions, shortId } from "./sessions.mjs";
import { readLines } from "./store.mjs";
import { clientFor, entriesIn } from "./book.mjs";
import { thisComputer } from "./clients.mjs";
import { localBook } from "./book-local.mjs";
import { isEmpty, localDate } from "./deliver.mjs";
import { decrypt, recordKey } from "./keys.mjs";
import { AccountError, account, accountToken, call } from "./account.mjs";
import { transcripts } from "./import.mjs";
import { claudeTranscriptPath, fileLines, fmtDur, parseChat } from "./chat.mjs";

export class NotFound extends Error {}
// A session recorded on another computer: only that computer has the key to read it.
export const ELSEWHERE = "Recorded on another computer: it can only be read there.";
export class Elsewhere extends NotFound { constructor() { super(ELSEWHERE); } }
const signedIn = () => !!account().session;
const day = (ms) => localDate(ms);
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return localDate(x); };
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
export const clientText = (c) => (c ? c : c === false ? "not client work" : "unassigned");

// A session named by its short id (s_1a2b3c), its full id (claude-code-<id>), the agent's own id,
// an entry key (<id>|<date>), or latest (in --cwd's folder, if given).
export function findLocal(ref, { cwd, list = sessions() } = {}) {
  if (!ref) return undefined;
  if (ref === "latest") {
    const mine = cwd ? list.filter((s) => sameFolder(s.cwd, cwd)) : list;
    return [...mine].sort((a, b) => a.end.localeCompare(b.end)).at(-1);
  }
  const id = String(ref).split("|")[0];
  return list.find((s) => shortId(s) === ref || s.session === ref || s.id === ref || s.id === id);
}

// --- The account ---------------------------------------------------------------------------------

// The account's entries in a range (at most 400 days), with your changes; null when this computer
// isn't signed in. Throws AccountError when the account can't be reached.
async function accountEntries(from, to) {
  if (!signedIn()) return null;
  const token = await accountToken();
  return (await call("GET", `/v1/entries?from=${from}&to=${to}`, null, token)).entries;
}
async function download(kind, id) {
  const token = await accountToken();
  const { blob } = await call("GET", `/api/sync/${kind}/${encodeURIComponent(id)}`, null, token);
  const k = recordKey();
  if (!k) throw new Elsewhere();
  try { return decrypt(k.key, Buffer.from(blob, "base64")); }
  catch { throw new Elsewhere(); }
}

const localEntries = (from, to) => entriesIn(localBook(), { from, to });
const recordedOnly = (list) => list.filter((e) => e.kind !== "manual" && e.session);
const today = () => day(Date.now());

// The session a reference names: { id, local (this computer's record, if any) }. Not here: looked
// for in the account's entries of the last 400 days, when signed in.
export async function resolve(ref, { cwd } = {}) {
  const local = findLocal(ref, { cwd });
  if (local) return { id: local.id, local };
  if (ref === "latest") throw new NotFound(cwd ? "No session recorded in this folder on this computer yet." : "No session recorded on this computer yet.");
  if (/^(claude-code|codex)-/.test(ref)) return { id: String(ref).split("|")[0], local: null };
  let found;
  try { found = (await accountEntries(addDays(today(), -399), addDays(today(), 1)))?.find((e) => e.short === ref || e.key === ref || e.session === ref); }
  catch (e) { if (!(e instanceof AccountError)) throw e; throw new NotFound(`No session ${ref} on this computer, and your account couldn't be reached: ${e.message}`); }
  if (found) return { id: found.session, local: null };
  throw new NotFound(`No session ${ref} on this computer${signedIn() ? " or on your account (last 400 days)" : " (sign in to look on your account too: workstub login)"}. List them with: workstub sessions`);
}

// A session's entries (hours per day, client, billable, description): the account's when it can be
// reached (every computer's changes), else this computer's.
async function entriesOf(id, from, to) {
  try { const list = await accountEntries(from, to); if (list) return { entries: list.filter((e) => e.session === id), from: "account" }; } catch (e) { if (!(e instanceof AccountError)) throw e; }
  return { entries: (await localEntries(from, to)).filter((e) => e.session === id), from: "computer" };
}

// --- One session's timeline (workstub session) ----------------------------------------------------

// The record's lines: this computer's, or the account's copy decrypted here.
async function recordOf(target) {
  if (target.local) return { lines: readLines(target.local.path), source: "this computer" };
  if (!signedIn()) throw new NotFound(`${target.id} isn't on this computer. Sign in to read it from your account: workstub login`);
  const text = (await download("session", target.id)).toString("utf8");
  return { lines: text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)), source: "your account, decrypted on this computer" };
}

const count = (list) => { const m = new Map(); for (const x of list) m.set(x, (m.get(x) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))); };

// Another computer's session: what its entries say (hours by day, client), no record.
async function fromEntries(target) {
  const { entries, from } = await entriesOf(target.id, addDays(today(), -399), addDays(today(), 1));
  const e = entries[0] || {};
  return {
    short: e.short || shortId({ id: target.id }), id: target.id, agent: e.agent ?? splitId(target.id).agent, elsewhere: true, imported: !!e.imported,
    client: entries.length ? e.client : null, clientHow: e.clientHow ?? null, entriesFrom: from,
    days: entries.map((x) => ({ key: x.key, date: x.date, recorded: x.recorded, hours: x.hours, billable: x.billable, description: x.description, edited: x.edited })),
  };
}

export async function timeline(ref, { cwd } = {}) {
  const target = await resolve(ref, { cwd });
  let rec;
  try { rec = await recordOf(target); }
  catch (e) { if (e instanceof Elsewhere) return fromEntries(target); throw e; }
  const { lines } = rec;
  const s = sessionOf(lines, { path: target.local?.path ?? null, id: target.id });
  if (!s) throw new NotFound(`The record of ${target.id} is empty.`);
  const { entries, from } = await entriesOf(s.id, addDays(day(s.start), -1), addDays(day(s.end), 1));
  const ev = lines.map((l) => ({ ms: Date.parse(l.t), kind: l.ev, tool: l.tool })).sort((a, b) => a.ms - b.ms);
  const stretches = [];
  for (const [i, e] of ev.entries()) {
    if (!i || !countsGap(e.ms - ev[i - 1].ms, ev[i - 1].kind, e.kind)) stretches.push({ start: e.ms, end: e.ms, prompts: 0, tools: 0 });
    const st = stretches.at(-1);
    st.end = e.ms;
    if (e.kind === "prompt") st.prompts++;
    if (e.kind === "tool") st.tools++;
  }
  return {
    short: shortId(s), id: s.id, agent: s.agent, source: rec.source, imported: s.imported,
    chain: s.chain.ok ? { ok: true, events: s.chain.count } : { ok: false, why: s.chain.why },
    folder: s.cwd ?? null, start: s.start, end: s.end, active: s.active, prompts: s.prompts, toolCalls: s.tools,
    client: entries.length ? entries[0].client : null, clientHow: entries[0]?.clientHow ?? null, entriesFrom: from,
    days: entries.map((e) => ({ key: e.key, date: e.date, recorded: e.recorded, hours: e.hours, billable: e.billable, description: e.description, edited: e.edited })),
    stretches: stretches.map((x) => ({ start: new Date(x.start).toISOString(), end: new Date(x.end).toISOString(), prompts: x.prompts, tools: x.tools })),
    tools: Object.fromEntries(count(lines.filter((l) => l.ev === "tool").map((l) => l.tool || "tool"))),
    programs: Object.fromEntries(count(lines.flatMap((l) => l.cmd || []))),
    files: s.files,
  };
}

// The client line, then hours by day: from the entries.
function clientAndDays(t) {
  const billable = t.days.length ? (t.days.every((d) => d.billable) ? "billable" : t.days.some((d) => d.billable) ? "partly billable" : "not billable") : null;
  const out = [`Client: ${clientText(t.client)}${t.clientHow === "auto" ? " (folder)" : ""}${billable ? ` · ${billable}` : ""}`];
  if (t.days.length) {
    out.push("Hours by day:");
    for (const d of t.days) out.push(`  ${d.date}  ${d.hours} h billed (${d.recorded} h recorded)${d.billable ? "" : ", not billable"}${d.description ? `  ${JSON.stringify(cut(d.description.split("\n")[0], 100))}` : ""}`);
  }
  return out;
}

const hhmm = (t) => new Date(t).toLocaleTimeString("en-CA", { hour: "2-digit", minute: "2-digit", hour12: false });
const when = (t) => new Date(t).toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const top = (obj, n) => { const e = Object.entries(obj); return e.slice(0, n).map(([k, v]) => `${k} ${v}`).join(", ") + (e.length > n ? `, and ${e.length - n} more` : ""); };

// A path inside the session's folder, shown from it (either slash: the record may be from Windows).
export const inFolder = (f, folder) => {
  if (!folder) return f;
  const base = folder.replace(/[\\/]+$/, "");
  return f.length > base.length + 1 && f.startsWith(base) && /[\\/]/.test(f[base.length]) ? f.slice(base.length + 1) : f;
};

export function formatTimeline(t) {
  const out = [];
  if (t.elsewhere) return [`Session ${t.short} · ${t.agent}${t.imported ? " · imported" : ""}`, ELSEWHERE, ...clientAndDays(t)].join("\n");
  out.push(`Session ${t.short} · ${t.agent} · ${when(t.start)} to ${day(t.start) === day(t.end) ? hhmm(t.end) : when(t.end)}, ${fmtDur(t.active)} active${t.imported ? " · imported" : ""}`);
  out.push(`Record: ${t.chain.ok ? `record intact (${plural(t.chain.events, "event")})` : `fails its check (${t.chain.why})`}, from ${t.source}. Id: ${t.id}`);
  const [client, ...days] = clientAndDays(t);
  out.push(client);
  if (t.folder) out.push(`Folder: ${t.folder}`);
  out.push(...days);
  const shown = t.stretches.slice(-30);
  out.push(`Active stretches${t.stretches.length > shown.length ? ` (the last ${shown.length} of ${t.stretches.length})` : ""}:`);
  for (const s of shown) out.push(`  ${day(s.start) === day(t.start) ? "" : `${day(s.start)} `}${hhmm(s.start)} to ${hhmm(s.end)}  ${fmtDur(Date.parse(s.end) - Date.parse(s.start))}  ${plural(s.prompts, "prompt")}, ${plural(s.tools, "tool call")}`);
  out.push(`${plural(t.prompts, "prompt")}, ${plural(t.toolCalls, "tool call")}.`);
  if (Object.keys(t.tools).length) out.push(`Tools: ${top(t.tools, 15)}`);
  if (Object.keys(t.programs).length) out.push(`Programs: ${top(t.programs, 15)}`);
  if (t.files.length) out.push(`Files touched (${t.files.length}${t.folder ? `, from the folder` : ""}): ${t.files.slice(0, 40).map((f) => inFolder(f, t.folder)).join(", ")}${t.files.length > 40 ? `, and ${t.files.length - 40} more` : ""}`);
  out.push("What was said isn't in the record: workstub chat " + t.short);
  return out.join("\n");
}

// --- One session's chat (workstub chat) ------------------------------------------------------------

const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const isFile = (p) => { try { return !!p && statSync(p).isFile(); } catch { return false; } };
const splitId = (id) => { const m = /^(claude-code|codex)-(.+)$/.exec(id); return m ? { agent: m[1], session: m[2] } : { agent: null, session: id }; };

// Where the agent's transcript of a session is on this computer, if it still is.
export function localTranscript(target) {
  const s = target.local;
  const { agent, session } = s ? { agent: s.agent, session: s.session } : splitId(target.id);
  if (isFile(s?.transcript)) return s.transcript;
  if (agent === "claude-code" && s?.cwd) { const p = claudeTranscriptPath(claudeDir(), s.cwd, session); if (isFile(p)) return p; }
  return transcripts({ agent: agent || undefined }).find((t) => t.session === session)?.path ?? null;
}

// The chat's text, and where it came from.
async function chatOf(target, short) {
  const path = localTranscript(target);
  if (path) return { text: fileLines(path), source: "the transcript on this computer" };
  if (!signedIn()) throw new NotFound(`The agent's transcript of ${short} isn't on this computer any more (Claude Code keeps about 30 days). Sign in to read your account's chat backup, if you keep chats: workstub login`);
  try { return { text: gunzipSync(await download("chat", target.id)).toString("utf8"), source: "your account's chat backup, decrypted on this computer" }; }
  catch (e) {
    if (e instanceof AccountError && /keeps no chat/.test(e.message)) throw new NotFound(`The agent's transcript of ${short} isn't on this computer, and your account keeps no chat of this session (chats are kept when keepChats is on, with Workstub Professional). Its timeline: workstub session ${short}`);
    throw e;
  }
}

// -> { chat, meta, source } for lib/chat.mjs: formatChat.
export async function chat(ref, { cwd } = {}) {
  const target = await resolve(ref, { cwd });
  const s = target.local;
  const short = s ? shortId(s) : shortId({ id: target.id });
  const { text, source } = await chatOf(target, short);
  const parsed = parseChat(text);
  const first = s?.start ?? parsed.items[0]?.t, last = s?.end ?? parsed.items.at(-1)?.t;
  let meta = { short, id: target.id, agent: s?.agent ?? splitId(target.id).agent ?? parsed.agent };
  if (first) {
    const { entries } = await entriesOf(target.id, addDays(day(first), -1), addDays(day(last), 1));
    meta = { ...meta, start: s?.start, end: s?.end, active: s?.active, client: entries.length ? entries[0].client : s ? null : undefined };
  }
  return { chat: parsed, meta, source };
}

// --- Finding sessions (workstub sessions) -----------------------------------------------------------

// Sessions in a range, newest first: [{ short, id, agent, client, from, to, hours, recorded,
// description, billable, keys, here, imported }], and a note when the account wasn't read.
export async function listSessions({ from, to, client, agent, grep, chats = false, limit = 50 } = {}) {
  to ??= today();
  from ??= addDays(to, -30);
  let note = null, entries = recordedOnly(await localEntries(from, to));
  if (signedIn()) {
    try { const byKey = new Map(entries.map((e) => [e.key, e])); for (const e of recordedOnly(await accountEntries(from, to))) byKey.set(e.key, e); entries = [...byKey.values()]; }
    catch (e) { if (!(e instanceof AccountError)) throw e; note = `your account couldn't be reached (${e.message.split("\n")[0]}): this computer's sessions only`; }
  } else note = "not signed in: this computer's sessions only";
  const here = new Map(sessions().map((s) => [s.id, s]));
  const by = new Map();
  for (const e of entries.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))) {
    const g = by.get(e.session) || { short: e.short, id: e.session, agent: e.agent, client: e.client, from: e.date, to: e.date, hours: 0, recorded: 0, ms: 0, description: "", billable: [], keys: [], here: here.has(e.session), imported: !!e.imported };
    g.to = e.date; g.hours += e.hours || 0; g.recorded += e.recorded || 0; g.ms += e.recordedMs ?? (e.recorded || 0) * 36e5; g.billable.push(e.billable); g.keys.push(e.key);
    if (!g.description && e.description) g.description = e.description;
    by.set(e.session, g);
  }
  // This computer's sessions of no time recorded have no entry (nothing to bill), and are still
  // sessions: listed at 0 h, with the client they are for.
  const assignments = (await localBook().read()).assignments || {};
  for (const s of here.values()) {
    if (by.has(s.id) || isEmpty(s) || day(s.end) < from || day(s.start) > to) continue;
    const { client } = clientFor(s.id, placeOf(s.cwd), assignments, undefined, thisComputer());
    by.set(s.id, { short: shortId(s), id: s.id, agent: s.agent, client, from: day(s.start), to: day(s.end), hours: 0, recorded: 0, ms: 0, description: "", billable: [true], keys: [], here: true, imported: !!s.imported });
  }
  let list = [...by.values()].map((g) => ({ ...g, hours: Math.round(g.hours * 100) / 100, recorded: Math.round(g.recorded * 100) / 100, billable: g.billable.every(Boolean) ? true : g.billable.some(Boolean) ? "partly" : false }));
  const low = (s) => String(s ?? "").toLowerCase();
  if (client) list = list.filter((g) => (low(client) === "none" ? g.client === null : low(g.client) === low(client)));
  if (agent) list = list.filter((g) => g.agent === agent);
  if (grep) {
    const q = low(grep), out = [];
    for (const g of list) {
      if (low(g.description).includes(q) || low(g.short) === q) { out.push(g); continue; }
      if (!chats) continue;
      const hit = await chatMatch(g, q, here.get(g.id) || null);
      if (hit) out.push({ ...g, match: hit });
    }
    list = out;
  }
  list.sort((a, b) => (b.to + b.id).localeCompare(a.to + a.id));
  return { from, to, total: list.length, sessions: list.slice(0, limit), note };
}

// A session's chat (this computer's transcript, or the account's backup) holding the text: the first
// matching line, or null. Sessions without a chat anywhere don't match.
async function chatMatch(g, q, local) {
  let text;
  try { ({ text } = await chatOf({ id: g.id, local }, g.short)); }
  catch (e) { if (e instanceof NotFound || e instanceof AccountError) return null; throw e; }
  // Text without spaces, quotes or backslashes reads the same in the transcript's JSON: a chat
  // that doesn't hold it isn't parsed (parsing a long chat takes a while).
  if (/^[\x21-\x7e]+$/.test(q) && !/["\\]/.test(q) && !(typeof text === "string" ? [text] : text).some((l) => l.toLowerCase().includes(q))) return null;
  const item = parseChat(text).items.find((i) => i.text.toLowerCase().includes(q));
  if (!item) return null;
  const at = item.text.toLowerCase().indexOf(q);
  return `${item.kind}: ${at > 60 ? "…" + item.text.slice(at - 40, at + 100) : item.text.slice(0, 140)}`;
}

const md = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
export function formatSessions(r) {
  const out = [];
  if (!r.sessions.length) out.push(`No sessions from ${r.from} to ${r.to}${r.note ? ` (${r.note})` : ""}.`);
  else {
    out.push(`Sessions from ${r.from} to ${r.to}, newest first${r.total > r.sessions.length ? ` (${r.sessions.length} of ${r.total}: narrow with --from, --to, --client or --grep)` : ` (${r.total})`}${r.note ? `; ${r.note}` : ""}:`);
    for (const g of r.sessions) {
      const days = g.from === g.to ? md(g.from) : `${md(g.from)} to ${md(g.to)}`;
      out.push(`  ${g.short}  ${days.padEnd(16)} ${g.agent.padEnd(11)} ${cut(clientText(g.client), 18).padEnd(18)} ${(g.ms > 0 && g.hours === 0 && g.recorded === 0 ? "< 0.01" : g.hours.toFixed(2)).padStart(6)} h${g.billable === true ? " " : g.billable ? "~" : "*"}  ${cut(g.description.split("\n")[0], 80)}`);
      if (g.match) out.push(`      chat: ${g.match}`);
    }
    if (r.sessions.some((g) => g.billable !== true)) out.push("  (* not billable, ~ partly)");
    out.push("Open one: workstub session <id> (its timeline) or workstub chat <id> (what was said).");
  }
  return out.join("\n");
}
