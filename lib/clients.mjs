// Your settings, all in ~/.workstamp: clients (folders, rate, schedules, email), your business
// details, billable-hour changes, and what has been delivered.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";

const file = (name) => join(home(), name);
export const clients = () => readJson(file("clients.json"), {});
export const saveClients = (all) => writeJson(file("clients.json"), all);
export const profile = () => readJson(file("profile.json"), {});
export const saveProfile = (p) => writeJson(file("profile.json"), p);
export const adjustments = () => readJson(file("adjustments.json"), {});
export const saveAdjustments = (a) => writeJson(file("adjustments.json"), a);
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
