// workstub sync (any signed-in account, free or Professional): sends this computer's work to the
// account, so the MCP server and API see it, and (Professional) documents can be made and
// delivered on schedule even when it's off.
//   settings: clients, your details, hour changes, work added by hand. The newest copy wins
//     between computers, but only for what this computer held (lib/scope.mjs: mergeHeld): every
//     other client's stays as the account has it. Who each session is for, and who each
//     computer's work is for, are merged per session and per computer, the newest choice winning.
//     Then this computer keeps only its own clients' part of the account's settings, documents
//     and figures (lib/scope.mjs).
//   every session: the full record, encrypted with this computer's record key (each computer has
//     its own, made at its first sync), plus one readable entry per
//     day (times, hours, summary, and a hash of the folder, never the folder), signed by this
//     computer. Who it is for comes from your choices, not from the entry.
//   Professional, with keepChats on (the keepChats setting): each session's chat, the transcript the
//     agent keeps (its path is in the record), gzipped and encrypted with this computer's key. At most
//     20 MB a chat; a bigger one is skipped with a note. A chat deleted on the account (the app,
//     the API or the MCP server) is never sent again: the account lists them (deletedChats).
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";
import { adjustments, assignments, clients, computers, documents, ledger, manual, profile, saveDocuments, saveLedger, writeAssignments, writeClients, writeComputers, writeProfile, writeAdjustments, writeManual, daySummaryOf } from "./clients.mjs";
import { mergeAssignments } from "./book.mjs";
import { placeOf, sessions } from "./sessions.mjs";
import { PARTS, heldOf, keepOnly, mergeHeld, scopeOf } from "./scope.mjs";
import { dayEntries, isEmpty } from "./deliver.mjs";
import { device, deviceId, dropReset, encrypt, endReset, fingerprint, fromCode, pendingReset, recordKey, signEntry, startReset, takeResetKey, toCode, useRecoveryCode } from "./keys.mjs";
import { AccountError, account, accountToken, call, planToken } from "./account.mjs";
import { saveCache } from "./statusline.mjs";
import { Busy, withLock } from "./lock.mjs";
import plugin from "../.claude-plugin/plugin.json" with { type: "json" };

// This helper's version and OS: sent with this computer's key when it syncs, so the account's
// owner hears which plugin a new computer runs (never stored), and in status --json, for the
// agent's problem reports.
export const about = () => ({ version: plugin.version, os: `${process.platform}-${process.arch}` });

const statePath = () => join(home(), "sync.json");
export const syncState = () => readJson(statePath(), { configUpdated: null, sessions: {} });
// The last sync's error ({ at, message }), kept until a sync works; null when the last one did.
const errorPath = () => join(home(), "sync-error.json");
export const lastSyncError = () => readJson(errorPath(), null);
// A change saved here while a sync runs (lib/clients.mjs: touch) keeps its newer time.
const saveState = (s) => { const t = [s.configUpdated, syncState().configUpdated].filter(Boolean).sort().at(-1); writeJson(statePath(), { ...s, configUpdated: t ?? s.configUpdated }); };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const MAX_CHAT = 20 * 1024 * 1024;

export function localConfig(state = syncState()) {
  const { seq, numbers, ...me } = profile();
  return { clients: clients(), profile: { ...me, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }, adjustments: adjustments(), manual: manual(), assignments: assignments(), computers: computers(), updated: state.configUpdated || new Date(0).toISOString() };
}

// The account's settings and documents, as this computer keeps them: only its own clients'
// (lib/scope.mjs). Choices and computers' answers are merged with this computer's (one made here
// while syncing stays). The rest is taken only if nothing changed here since the sync began
// (started: the settings' time then); otherwise the next sync does it. Returns what this computer
// now holds, or null.
function keepMine(config, accountDocs, all, started) {
  const own = all.map((s) => ({ id: s.id, place: placeOf(s.cwd) }));
  const id = deviceId();
  const chosen = mergeAssignments(assignments(), config.assignments), answers = mergeAssignments(computers(), config.computers);
  const byId = new Map([...documents(), ...(accountDocs || [])].map((d) => [d.id, d]));
  const docs = [...byId.values()].slice(-500);
  const scope = scopeOf({ own, assignments: chosen, computers: answers, device: id, documents: docs });
  const kept = keepOnly({ ...config, assignments: chosen, computers: answers }, scope, { own, device: id });
  writeAssignments(kept.assignments);
  writeComputers(kept.computers);
  saveDocuments(docs.filter((d) => scope.has(d.client)));
  const l = ledger();
  if (Object.keys(l).some((c) => !scope.has(c))) saveLedger(Object.fromEntries(Object.entries(l).filter(([c]) => scope.has(c))));
  if (syncState().configUpdated !== started) return null;
  writeClients(kept.clients);
  const { tz, seq, numbers, ...me } = config.profile || {};
  writeProfile({ ...me });
  writeAdjustments(kept.adjustments);
  writeManual(kept.manual);
  return heldOf(kept);
}

// Everything is sent again on the next sync: after this computer's record key changed.
const sendAllAgain = () => { const s = syncState(); s.sessions = {}; s.sent = {}; delete s.chats; saveState(s); };

// workstub key --use: this computer takes back its own key (after a reinstall). Signed in, the
// account switches this computer to it (newRecordKey); otherwise it is kept for the first sync.
export async function useCode(code, opts) {
  const key = fromCode(code);
  if (!account().session) { useRecoveryCode(code); return null; }
  return newRecordKey({ ...opts, key });
}

// workstub key --new (or --use with key): this computer's new record key. The account deletes
// what this computer sent with its old key and switches it to the new one; then this computer
// sends everything again. Other computers' records stay. Each step can be repeated, so running
// it again after a crash finishes the same reset (lib/keys.mjs: startReset). Never touches the
// records on this computer. Returns the recovery code and what sync sent.
export const newRecordKey = (opts) => locked(() => startOver(opts));
async function startOver({ log = () => {}, key: given } = {}) {
  const token = await accountToken();
  const reset = startReset(given);
  const key = Buffer.from(reset.key, "base64");
  if (reset.stage === "made") {
    const d = device();
    const same = recordKey()?.key.equals(key);
    let r;
    try { r = await call("POST", "/api/sync/key", { device: { id: d.id, public: d.publicKey, ...about() }, keyfp: fingerprint(key) }, token); }
    catch (e) { if (e.status >= 400 && e.status < 500) dropReset(); throw e; }
    if (!same || r.deleted) sendAllAgain();
    takeResetKey();
  }
  return { code: toCode(key), ...(await syncNow({ log })) };
}

// One sync at a time on this computer (sync.lock in the Workstub folder): one that read a
// session's record can't send it after another sent more of it. The next one waits its turn.
async function locked(fn) {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  try { return await withLock(join(home(), "sync.lock"), fn); }
  catch (e) { if (e instanceof Busy) throw new AccountError("Another sync is running on this computer. Try again in a minute."); throw e; }
}

export const sync = (opts) => locked(async () => {
  try { const r = await syncNow(opts); rmSync(errorPath(), { force: true }); return r; }
  catch (e) { writeJson(errorPath(), { at: new Date().toISOString(), message: String(e?.message || e).slice(0, 500) }); throw e; }
});
// A change to this computer's settings (assign) waits for a running sync, which would otherwise
// write back what it read before the change.
export const betweenSyncs = locked;
async function syncNow({ log = () => {} } = {}) {
  const token = await accountToken();
  if (pendingReset()?.stage === "made") throw new AccountError("Changing this computer's record key didn't finish. Finish it: workstub key --new");
  const state = syncState();
  const remote = await call("GET", "/api/sync/config", null, token);
  // This computer's own key, made at its first sync. The account checks each upload against it.
  const rk = recordKey({ make: true });
  const keyfp = fingerprint(rk.key);
  const d = device();
  const me = { id: d.id, public: d.publicKey, ...about() };

  const started = state.configUpdated;
  const local = localConfig(state);
  // What this computer held after its last sync; before this version, it held everything it has.
  const held = state.held ?? heldOf(local);
  // The account's settings are newer: they are what goes back (with its time; a computer that
  // never synced has none, which the account would take as now). Else this computer's copy decides
  // only what it held; the account's stays for every other client. Sent with held, so the account
  // merges again against its own latest copy (server/records.mjs: saveConfig).
  const newer = remote.config && Date.parse(remote.config.updated) > Date.parse(local.updated);
  const { tz, seq, numbers, ...theirs } = remote.config?.profile || {};
  const config = newer
    ? { ...local, ...Object.fromEntries(PARTS.map((p) => [p, remote.config[p] || {}])), profile: { ...theirs, tz: local.profile.tz }, updated: remote.config.updated }
    : { ...local, ...Object.fromEntries(PARTS.map((p) => [p, mergeHeld(remote.config?.[p], local[p], held[p])])) };
  const r = await call("POST", "/api/sync/config", { config, held, device: me, keyfp }, token);
  if (newer) log("Settings updated from your account.");
  // resend: the account no longer holds what this computer sent (its key was replaced before keys were per computer).
  if (r.resend) { state.sessions = {}; state.sent = {}; delete state.chats; }
  // What this helper sent, its own list: sessions is also written by older helpers on this computer
  // (open agent sessions keep the helper they started with), which mark sessions their own way;
  // sharing it made each send every session again, every minute. Starts from sessions once.
  state.sent ??= { ...state.sessions };
  // The account's settings and documents (what is invoiced), this computer's clients' only.
  const all = sessions();
  const theirsNow = r.config || remote.config;
  const holds = theirsNow ? keepMine(theirsNow, remote.documents, all, started) : null;
  if (holds) { state.held = holds; state.configUpdated = theirsNow.updated; }

  let sent = 0;
  for (const s of all) {
    if (!s.chain.ok) { log(`${s.id}: not sent, its record is broken (${s.chain.why})`); continue; }
    if (isEmpty(s)) continue;
    const days = dayEntries(s, daySummaryOf(s));
    // v3: each day's own description (0.6.20); a description that changes sends the session again.
    const mark = sha(`v3|${s.chain.head}|${days.map((e) => e.summary).join("\n")}`);
    if (state.sent[s.id] === mark) continue;
    const entries = days.map((entry) => ({ entry, sig: signEntry(entry, d) }));
    const blob = encrypt(rk.key, readFileSync(s.path)).toString("base64");
    // older: the account has a newer copy (sent from elsewhere, or by a sync that read it later): done.
    const r = await call("POST", "/api/sync/session", { device: me, keyfp, session: { id: s.id, head: s.chain.head, count: s.chain.count, last: s.end }, blob, entries }, token);
    state.sent[s.id] = mark;
    saveState(state);
    if (!r.older) sent++;
  }
  saveState(state);

  // Chats go only with Professional: asked afresh when they are on, so a plan started a minute ago counts.
  let chats = 0;
  const chatToken = profile().keepChats ? await planToken({ refresh: true }).then((p) => p.token, () => null) : null;
  if (chatToken) {
    state.chats ??= {};
    const deleted = new Set(remote.deletedChats || []);
    for (const s of all) {
      if (!s.chain.ok || !s.transcript || deleted.has(s.id) || isEmpty(s)) continue;
      let st;
      try { st = statSync(s.transcript); } catch { continue; }
      if (!st.isFile()) continue;
      const mark = `${st.size}|${st.mtimeMs}`;
      if (state.chats[s.id] === mark) continue;
      const blob = st.size > MAX_CHAT ? null : encrypt(rk.key, gzipSync(readFileSync(s.transcript))).toString("base64");
      if (!blob || blob.length > 4_000_000) log(`${s.id}: chat not kept: over 20 MB${blob ? " compressed" : ""}`);
      else if ((await call("POST", "/api/sync/chat", { device: me, keyfp, session: s.id, blob }, chatToken)).kept) chats++;
      state.chats[s.id] = mark;
      saveState(state);
    }
  }
  endReset();
  // The status line's figures, kept here so it never needs the network (lib/statusline.mjs).
  try { saveCache(await call("GET", "/v1/earnings", null, token)); } catch {}
  saveState({ ...syncState(), at: new Date().toISOString() });
  return { sent, chats, made: rk.made ? rk.code : undefined };
}
