// Your settings, all in ~/.workstamp: clients (folders, rate, schedules, email), your business
// details, billable-hour changes, and what has been delivered.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";

const file = (name) => join(home(), name);
export const clients = () => readJson(file("clients.json"), {});
export const profile = () => readJson(file("profile.json"), {});
// Your changes to recorded entries ({ key: { hours?, description?, billable? } }; older ones
// are a number of hours), and work added by hand ({ key: entry }).
export const adjustments = () => readJson(file("adjustments.json"), {});
export const manual = () => readJson(file("manual.json"), {});
export const documents = () => readJson(file("documents.json"), []);
// write*: store as is (used when taking settings from the account); save*: a change made here,
// which then counts as the newest copy of the settings.
export const writeClients = (all) => writeJson(file("clients.json"), all);
export const writeProfile = (p) => writeJson(file("profile.json"), p);
export const writeAdjustments = (a) => writeJson(file("adjustments.json"), a);
export const writeManual = (m) => writeJson(file("manual.json"), m);
export const saveDocuments = (d) => writeJson(file("documents.json"), d);
const touch = () => { const p = file("sync.json"); const s = readJson(p, { sessions: {} }); writeJson(p, { ...s, configUpdated: new Date().toISOString() }); };
export const saveClients = (all) => { writeClients(all); touch(); };
export const saveProfile = (p) => { writeProfile(p); touch(); };
export const saveAdjustments = (a) => { writeAdjustments(a); touch(); };
export const saveManual = (m) => { writeManual(m); touch(); };
// { [client]: { [doc]: { next, periods: [{ from, until, files, number?, emailed?, clientDue?, clientSent?, revised? }] } } }
export const ledger = () => readJson(file("deliveries.json"), {});
export const saveLedger = (l) => writeJson(file("deliveries.json"), l);

export const summaryPath = (id) => join(home(), "summaries", `${id}.md`);
export const summaryOf = (s) => { try { return readFileSync(summaryPath(s.id), "utf8").trim(); } catch { return ""; } };
export const firstLine = (t) => t.split("\n")[0];
export const workOf = (s) => firstLine(summaryOf(s)) || `${s.tools} tool call${s.tools === 1 ? "" : "s"} across ${s.files.length} file${s.files.length === 1 ? "" : "s"}`;

// The client a folder belongs to: the one with the longest matching path.
export function clientOf(cwd, all = clients()) {
  if (!cwd) return null;
  let best = null;
  for (const [name, c] of Object.entries(all)) {
    for (const p of c.paths) {
      if ((cwd === p || cwd.startsWith(p.endsWith("/") ? p : p + "/")) && (!best || p.length > best.len)) best = { name, len: p.length };
    }
  }
  return best?.name ?? null;
}
