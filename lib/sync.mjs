// workstamp sync (Professional): sends this computer's work to the account, so documents can be
// made and delivered on schedule even when it's off.
//   settings: clients, your details, hour changes, work added by hand. The newest copy wins
//     between computers. Who each session is for is merged per session, the newest choice winning.
//   every session: the full record, encrypted with your record key, plus one readable entry per
//     day (times, hours, summary, and a hash of the folder, never the folder), signed by this
//     computer. Who it is for comes from your choices, not from the entry.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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
  for (const s of sessions()) {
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
  return { sent };
}
