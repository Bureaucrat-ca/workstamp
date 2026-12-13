// workstamp sync (Professional): sends this computer's work to the account, so documents can be
// made and delivered on schedule even when it's off.
//   settings: clients, your details, hour changes, work added by hand. The newest copy wins
//     between computers. Who each session is for is merged per session, the newest choice winning.
//   every session: the full record, encrypted with your record key, plus one readable entry per
//     day (times, hours, summary, and a hash of the folder, never the folder), signed by this
//     computer. Who it is for comes from your choices, not from the entry.
//   with keepChats on (workstamp setup --keep-chats on): each session's chat, the transcript the
//     agent keeps (its path is in the record), gzipped and encrypted with your record key. At most
//     20 MB a chat; a bigger one is skipped with a note.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";
import { sessions } from "./sessions.mjs";
import { adjustments, assignments, clients, manual, profile, summaryOf, writeAssignments, writeClients, writeProfile, writeAdjustments, writeManual } from "./clients.mjs";
import { mergeAssignments } from "./book.mjs";
import { dayEntries } from "./deliver.mjs";
import { device, encrypt, fingerprint, recordKey, signEntry } from "./keys.mjs";
import { AccountError, call, planToken } from "./account.mjs";

const statePath = () => join(home(), "sync.json");
export const syncState = () => readJson(statePath(), { configUpdated: null, sessions: {} });
const saveState = (s) => writeJson(statePath(), s);
const sha = (s) => createHash("sha256").update(s).digest("hex");
const MAX_CHAT = 20 * 1024 * 1024;
// After kept chats are deleted: send them again if keeping is turned back on.
export const forgetChats = () => { const s = syncState(); delete s.chats; saveState(s); };

export function localConfig(state = syncState()) {
  const { seq, numbers, ...me } = profile();
  return { clients: clients(), profile: { ...me, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }, adjustments: adjustments(), manual: manual(), assignments: assignments(), updated: state.configUpdated || new Date(0).toISOString() };
}

// Settings changed on another computer: take them.
function applyConfig(config) {
  writeClients(config.clients || {});
  const { tz, seq, numbers, ...me } = config.profile || {};
  writeProfile({ ...me });
  writeAdjustments(config.adjustments || {});
  writeManual(config.manual || {});
}

export async function sync({ log = () => {} } = {}) {
  const { token } = await planToken();
  const state = syncState();
  const remote = await call("GET", "/api/sync/config", null, token);
  let rk = recordKey();
  if (!rk) {
    if (remote.keyfp) throw new AccountError("Your account already has a record key from another computer. Enter its recovery code here: workstamp key --use <code>");
    rk = recordKey({ make: true });
    log("Made your record key. Save its recovery code somewhere safe; your other computers need it: workstamp key");
  }
  const keyfp = fingerprint(rk.key);
  if (remote.keyfp && remote.keyfp !== keyfp) throw new AccountError("This computer's record key isn't your account's. Enter the recovery code: workstamp key --use <code>");
  const d = device();
  const me = { id: d.id, public: d.publicKey };

  const local = localConfig(state);
  writeAssignments(mergeAssignments(local.assignments, remote.config?.assignments));
  if (remote.config && Date.parse(remote.config.updated) > Date.parse(local.updated)) {
    applyConfig(remote.config);
    state.configUpdated = remote.config.updated;
    log("Settings updated from your account.");
  }
  await call("POST", "/api/sync/config", { config: localConfig(state), device: me, keyfp }, token);

  let sent = 0;
  const all = sessions();
  for (const s of all) {
    if (!s.chain.ok) { log(`${s.id}: not sent, its record is broken (${s.chain.why})`); continue; }
    const summary = summaryOf(s);
    const mark = sha(`${s.chain.head}|${summary}`);
    if (state.sessions[s.id] === mark) continue;
    const entries = dayEntries(s, summary).map((entry) => ({ entry, sig: signEntry(entry, d) }));
    const blob = encrypt(rk.key, readFileSync(s.path)).toString("base64");
    await call("POST", "/api/sync/session", { device: me, keyfp, session: { id: s.id, head: s.chain.head, count: s.chain.count }, blob, entries }, token);
    state.sessions[s.id] = mark;
    saveState(state);
    sent++;
  }
  saveState(state);

  let chats = 0;
  if (profile().keepChats) {
    state.chats ??= {};
    for (const s of all) {
      if (!s.chain.ok || !s.transcript) continue;
      let st;
      try { st = statSync(s.transcript); } catch { continue; }
      if (!st.isFile()) continue;
      const mark = `${st.size}|${st.mtimeMs}`;
      if (state.chats[s.id] === mark) continue;
      const blob = st.size > MAX_CHAT ? null : encrypt(rk.key, gzipSync(readFileSync(s.transcript))).toString("base64");
      if (!blob || blob.length > 4_000_000) log(`${s.id}: chat not kept: over 20 MB${blob ? " compressed" : ""}`);
      else { await call("POST", "/api/sync/chat", { device: me, keyfp, session: s.id, blob }, token); chats++; }
      state.chats[s.id] = mark;
      saveState(state);
    }
  }
  return { sent, chats };
}
