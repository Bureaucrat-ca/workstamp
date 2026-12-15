// Your settings, all in the Workstub folder (lib/home.mjs): clients (rate, billing cycle, email), who each session is for,
// your business details, billable-hour changes, and what has been delivered.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";
import { placeOf, sessions } from "./sessions.mjs";
import { isFolderRule, learned, partOf, validClientName } from "./book.mjs";
import { deviceId } from "./keys.mjs";
import { dayOf, localDate } from "./deliver.mjs";

const file = (name) => join(home(), name);
export const profile = () => readJson(file("profile.json"), {});
// Your changes to recorded entries ({ key: { hours?, description?, billable? } }; older ones
// are a number of hours), and work added by hand ({ key: entry }).
export const adjustments = () => readJson(file("adjustments.json"), {});
export const manual = () => readJson(file("manual.json"), {});
// Who each session is for: { "<session>": { client: "<name>" | null, place, at } } (lib/book.mjs).
export const assignments = () => readJson(file("assignments.json"), {});
// Who each computer's work is for: { "<device id>": { client } | { several: true } | {}, at }.
export const computers = () => readJson(file("computers.json"), {});
export const thisComputer = () => { const id = deviceId(); return id ? computers()[id] : undefined; };
export const documents = () => readJson(file("documents.json"), []);

// For the recording hook (hooks/record.sh) and the status line, which read plain text only:
// places.tsv, "<place or session>\t<client or -none>" for every folder rule and every session you
// chose for, and "computer\t<client, -none or -several>" once this computer is answered. Written
// whenever clients, choices or this computer's answer change. (clients.txt, the names the hook used to
// list to the agent, is gone: names reach the agent only through the MCP server, as data.)
function caches(chosen = assignments(), mine = thisComputer()) {
  const line = (k, v) => `${k}\t${v === false || v === null ? "-none" : v}\n`;
  const places = [...learned(chosen)].map(([p, v]) => line(p, v)).join("") + Object.entries(chosen).filter(([id, a]) => "client" in a && !isFolderRule(id)).map(([id, a]) => line(id, a.client)).join("")
    + (mine?.several ? line("computer", "-several") : mine && "client" in mine ? line("computer", mine.client) : "");
  try {
    writeFileSync(file("places.tsv"), places);
    rmSync(file("clients.txt"), { force: true });
  } catch {}
}

// write*: store as is (used when taking settings from the account); save*: a change made here,
// which then counts as the newest copy of the settings.
// Names that aren't valid (lib/book.mjs: clientName), from an account written by something other
// than Workstub, are dropped: they could carry text meant for the agent.
const validClients = (all) => Object.fromEntries(Object.entries(all || {}).filter(([n]) => validClientName(n)));
export const writeClients = (all) => { all = validClients(all); writeJson(file("clients.json"), all); caches(); };
export const writeAssignments = (a) => { writeJson(file("assignments.json"), a); caches(a); };
export const writeComputers = (c) => { writeJson(file("computers.json"), c); caches(); };
export const writeProfile = (p) => writeJson(file("profile.json"), p);
export const writeAdjustments = (a) => writeJson(file("adjustments.json"), a);
export const writeManual = (m) => writeJson(file("manual.json"), m);
export const saveDocuments = (d) => writeJson(file("documents.json"), d);
const touch = () => { const p = file("sync.json"); const s = readJson(p, { sessions: {} }); writeJson(p, { ...s, configUpdated: new Date().toISOString() }); };
export const saveClients = (all) => { writeClients(all); touch(); };
export const saveAssignments = (a) => { writeAssignments(a); touch(); };
export const saveComputers = (c) => { writeComputers(c); touch(); };
export const saveProfile = (p) => { writeProfile(p); touch(); };
export const saveAdjustments = (a) => { writeAdjustments(a); touch(); };
export const saveManual = (m) => { writeManual(m); touch(); };
// { [client]: { [doc]: { next, periods: [{ from, until, files, number?, emailed?, clientDue?, clientSent?, revised? }] } } }
export const ledger = () => readJson(file("deliveries.json"), {});
export const saveLedger = (l) => writeJson(file("deliveries.json"), l);

// cwd is folder p or inside it, with / or \ (Windows) between folders.
const inside = (cwd, p) => cwd === p || ["/", "\\"].some((sep) => cwd.startsWith(p.endsWith(sep) ? p : p + sep));

// Sessions recorded under a folder become that client's, by your choice, unless you chose
// otherwise. folders: [[client, folder]]; the longest matching folder wins.
export function assignFolders(folders) {
  const next = { ...assignments() };
  const at = new Date().toISOString();
  let n = 0;
  for (const s of sessions()) {
    if (!s.cwd || next[s.id]) continue;
    let best = null;
    for (const [name, p] of folders) if (inside(s.cwd, p) && (!best || p.length > best[1].length)) best = [name, p];
    if (best) { next[s.id] = { client: best[0], place: placeOf(s.cwd), at }; n++; }
  }
  if (n) saveAssignments(next);
  return n;
}

// Clients used to have folders on each computer. The first time they are read here, the
// sessions in those folders become choices, so their history stays theirs, and the folders go.
export function clients() {
  const all = readJson(file("clients.json"), {});
  const old = Object.entries(all).filter(([, c]) => c.paths);
  if (!old.length) return all;
  assignFolders(old.flatMap(([n, c]) => c.paths.map((p) => [n, p])));
  for (const [, c] of old) delete c.paths;
  saveClients(all);
  return all;
}

export const summaryPath = (id) => join(home(), "summaries", `${id}.md`);
const readSummary = (id) => { try { return readFileSync(summaryPath(id), "utf8").trim(); } catch { return ""; } };
// An imported part (<id>.import-N) is the session's: described by its summary unless it has its own.
export const summaryOf = (s) => readSummary(s.id) || readSummary(partOf(s.id));
// A session's summary describes the days it had when written (kept in <id>.through; for a summary
// written before, the day it was written): later days get their own (daySummaryOf).
export const saveSummary = (s, text) => {
  mkdirSync(join(home(), "summaries"), { recursive: true });
  writeFileSync(summaryPath(s.id), text.trim() + "\n");
  if (s.end) writeFileSync(join(home(), "summaries", `${s.id}.through`), dayOf(Date.parse(s.end), s.zones?.at(-1)) + "\n");
};
const through = (id) => {
  try { return readFileSync(join(home(), "summaries", `${id}.through`), "utf8").trim(); } catch {}
  try { return localDate(statSync(summaryPath(id)).mtimeMs); } catch { return ""; }
};
// One day's description of a session (describe: <id>@<date>.md); an imported part's is its session's.
export const daySummaryPath = (id, date) => join(home(), "summaries", `${id}@${date}.md`);
const readDay = (id, date) => { try { return readFileSync(daySummaryPath(id, date), "utf8").trim(); } catch { return ""; } };
export const saveDaySummary = (id, date, text) => { mkdirSync(join(home(), "summaries"), { recursive: true }); writeFileSync(daySummaryPath(id, date), text.trim() + "\n"); };
// (date) -> what describes the session's work that day no task names: that day's own description,
// else the session's summary if it was written with that day in it.
export const daySummaryOf = (s) => {
  const own = readSummary(s.id) ? s.id : readSummary(partOf(s.id)) ? partOf(s.id) : null;
  const upTo = own ? through(own) : "";
  return (date) => readDay(s.id, date) || readDay(partOf(s.id), date) || (own && date <= upTo ? readSummary(own) : "");
};
export const firstLine = (t) => t.split("\n")[0];
export const workOf = (s) => firstLine(summaryOf(s)) || `${s.tools} tool call${s.tools === 1 ? "" : "s"} across ${s.files.length} file${s.files.length === 1 ? "" : "s"}`;
