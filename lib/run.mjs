// workstub make: one document for one period, saved under ~/Workstub/<client>/<doc>/.
//   Signed in: made by the account from every computer's synced work (sync runs first), so
//     invoice numbers come from one place; it can be emailed to you or the client too.
//   Not signed in: made from this computer's book.
//   Both through the API (POST /v1/documents), so it is listed with what the app made.
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clients } from "./clients.mjs";
import { localDate } from "./deliver.mjs";
import { NeedsSetup, periodName, resolvePeriod } from "./paperwork.mjs";
import { AccountError, accountToken, call, readPlan } from "./account.mjs";
import { sync } from "./sync.mjs";
import { api } from "./api.mjs";
import { localBook } from "./book-local.mjs";

export { periodName };
const safe = (s) => String(s).replace(/[^\w.-]/g, "_");
export const outRoot = () => process.env.WORKSTUB_OUT || join(homedir(), "Workstub");

function save(name, doc, files) {
  const dir = join(outRoot(), safe(name), doc);
  mkdirSync(dir, { recursive: true });
  for (const [f, data] of files) writeFileSync(join(dir, f), data);
  return files.map(([f]) => join(dir, f));
}

// This computer's book, as the API.
function local() {
  const call = api(localBook());
  return async (method, path, query = {}, body) => {
    const out = await call(method, path, query, body);
    if (out.status !== 200) throw new AccountError(out.body.error);
    return out.body;
  };
}

async function signedIn() {
  try { return await accountToken(); } catch (e) { if (e instanceof AccountError && /Sign in first/.test(e.message)) return null; throw e; }
}

// The book the commands work on, as the v1 API (lib/api.mjs). Signed in (free or Professional) it
// is the account's, the one the app, MCP server and API use: synced first so it has this
// computer's work, and again after a change so this computer has it. Otherwise it is this computer's.
// Returns call(method, path, query, body) -> the answer; a refusal throws AccountError with its reason.
export async function book() {
  const token = await signedIn();
  if (!token) return local();
  let made;
  try { ({ made } = await sync()); } catch (e) {
    // Offline: this computer's book; what changes here goes to the account on the next sync.
    if (!(e instanceof AccountError && /Couldn't reach/.test(e.message))) throw e;
    return Object.assign(local(), { offline: true, plan: !!readPlan(token) });
  }
  // Any command on the account can be the first sync: the new key's code is shown, not lost.
  if (made) process.stderr.write(`Made your record key. Its recovery code: ${made}\nKeep it somewhere safe; your other computers need it. Save it to a file: workstub key --save\n`);
  const remote = async (method, path, query = {}, body) => {
    const qs = new URLSearchParams(query).toString();
    const out = await call(method, path + (qs ? `?${qs}` : ""), body, token);
    if (method !== "GET") await sync();
    return out;
  };
  return Object.assign(remote, { account: true, plan: !!readPlan(token) });
}

// One document for a period by name (lib/paperwork.mjs: resolvePeriod), made through the API like
// the app and MCP server do (POST /v1/documents), on the book the commands work on; send: "me" or
// "client" emails it too (Professional). Returns { document, files: [paths] }, or null when there is
// no work in the period.
export async function make(name, doc, spec = "current", { send, now = new Date(), log = console.log } = {}) {
  const call = await book();
  if (send && !call.plan) throw new AccountError("Emailing needs Workstub Professional. See: workstub plan");
  let period;
  try { period = resolvePeriod(clients()[name], doc, spec, now); } catch (e) { if (e instanceof NeedsSetup) throw new AccountError(e.message); throw e; }
  const from = localDate(period.from), to = localDate(Date.parse(period.until) - 1);
  let out;
  try { out = await call("POST", "/v1/documents", {}, { client: name, from, to, make: [doc], ...(send ? { send } : {}) }); } catch (e) {
    if (!/^no (billable )?work/.test(e.message)) throw e;
    log(`${name}: no work recorded in ${periodName(period)}.`);
    return null;
  }
  const files = save(name, doc, out.files.map((f) => [f.name, Buffer.from(f.data, "base64")]));
  for (const p of files) log(p);
  const sent = out.document.sent;
  if (sent) log(sent.cc ? `sent to ${sent.to}, with you copied` : `emailed to ${sent.to}`);
  return { document: out.document, files };
}

export { resolvePeriod };
