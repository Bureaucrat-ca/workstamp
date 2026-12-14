// workstub sync (any signed-in account, free or Professional): sends this computer's work to the
// account, so the MCP server and API see it, and (Professional) documents can be made and
// delivered on schedule even when it's off.
//   settings: clients, your details, hour changes, work added by hand. The newest copy wins
//     between computers. Who each session is for, and who each computer's work is for, are merged
//     per session and per computer, the newest choice winning.
//   every session: the full record, encrypted with this computer's record key (each computer has
//     its own, made at its first sync), plus one readable entry per
//     day (times, hours, summary, and a hash of the folder, never the folder), signed by this
//     computer. Who it is for comes from your choices, not from the entry.
//   Professional, with keepChats on (the keepChats setting): each session's chat, the transcript the
//     agent keeps (its path is in the record), gzipped and encrypted with this computer's key. At most
//     20 MB a chat; a bigger one is skipped with a note. A chat deleted on the account (the app,
//     the API or the MCP server) is never sent again: the account lists them (deletedChats).
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";
import { sessions } from "./sessions.mjs";
import { adjustments, assignments, clients, computers, documents, manual, profile, saveDocuments, summaryOf, writeAssignments, writeClients, writeComputers, writeProfile, writeAdjustments, writeManual } from "./clients.mjs";
import { mergeAssignments } from "./book.mjs";
import { dayEntries, isEmpty } from "./deliver.mjs";
import { device, dropReset, encrypt, endReset, fingerprint, fromCode, pendingReset, recordKey, signEntry, startReset, takeResetKey, toCode, useRecoveryCode } from "./keys.mjs";
import { AccountError, account, accountToken, call, planToken } from "./account.mjs";
import { saveCache } from "./statusline.mjs";
import { Busy, withLock } from "./lock.mjs";

const statePath = () => join(home(), "sync.json");
export const syncState = () => readJson(statePath(), { configUpdated: null, sessions: {} });
const saveState = (s) => writeJson(statePath(), s);
const sha = (s) => createHash("sha256").update(s).digest("hex");
const MAX_CHAT = 20 * 1024 * 1024;

export function localConfig(state = syncState()) {
  const { seq, numbers, ...me } = profile();
  return { clients: clients(), profile: { ...me, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }, adjustments: adjustments(), manual: manual(), assignments: assignments(), computers: computers(), updated: state.configUpdated || new Date(0).toISOString() };
}

// Settings changed on another computer: take them.
function applyConfig(config) {
  writeClients(config.clients || {});
  const { tz, seq, numbers, ...me } = config.profile || {};
  writeProfile({ ...me });
  writeAdjustments(config.adjustments || {});
  writeManual(config.manual || {});
}

// Everything is sent again on the next sync: after this computer's record key changed.
const sendAllAgain = () => { const s = syncState(); s.sessions = {}; delete s.chats; saveState(s); };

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
    try { r = await call("POST", "/api/sync/key", { device: { id: d.id, public: d.publicKey }, keyfp: fingerprint(key) }, token); }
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

export const sync = (opts) => locked(() => syncNow(opts));
async function syncNow({ log = () => {} } = {}) {
  const token = await accountToken();
  if (pendingReset()?.stage === "made") throw new AccountError("Changing this computer's record key didn't finish. Finish it: workstub key --new");
  const state = syncState();
  const remote = await call("GET", "/api/sync/config", null, token);
  // This computer's own key, made at its first sync. The account checks each upload against it.
  const rk = recordKey({ make: true });
  const keyfp = fingerprint(rk.key);
  const d = device();
  const me = { id: d.id, public: d.publicKey };

  const local = localConfig(state);
  writeAssignments(mergeAssignments(local.assignments, remote.config?.assignments));
  writeComputers(mergeAssignments(local.computers, remote.config?.computers));
  if (remote.config && Date.parse(remote.config.updated) > Date.parse(local.updated)) {
    applyConfig(remote.config);
    state.configUpdated = remote.config.updated;
    log("Settings updated from your account.");
  }
  // resend: the account no longer holds what this computer sent (its key was replaced before keys were per computer).
  if ((await call("POST", "/api/sync/config", { config: localConfig(state), device: me, keyfp }, token)).resend) { state.sessions = {}; delete state.chats; }
  // The account's documents, for workstub earnings (what is invoiced) on this computer.
  if (remote.documents) { const byId = new Map([...documents(), ...remote.documents].map((d) => [d.id, d])); saveDocuments([...byId.values()].slice(-500)); }

  let sent = 0;
  const all = sessions();
  for (const s of all) {
    if (!s.chain.ok) { log(`${s.id}: not sent, its record is broken (${s.chain.why})`); continue; }
    if (isEmpty(s)) continue;
    const summary = summaryOf(s);
    const mark = sha(`${s.chain.head}|${summary}`);
    if (state.sessions[s.id] === mark) continue;
    const entries = dayEntries(s, summary).map((entry) => ({ entry, sig: signEntry(entry, d) }));
    const blob = encrypt(rk.key, readFileSync(s.path)).toString("base64");
    // older: the account has a newer copy (sent from elsewhere, or by a sync that read it later): done.
    const r = await call("POST", "/api/sync/session", { device: me, keyfp, session: { id: s.id, head: s.chain.head, count: s.chain.count, last: s.end }, blob, entries }, token);
    state.sessions[s.id] = mark;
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
