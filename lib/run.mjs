// workstamp make: one document for one period, saved under ~/Workstamp/<client>/<doc>/.
//   Free: made here from this computer's records.
//   Professional: made by the account from every computer's synced work (sync runs first), so
//     invoice numbers come from one place; --email and --to-client send it too.
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { sessions } from "./sessions.mjs";
import { adjustments, clientOf, clients, manual, profile, summaryOf, writeProfile } from "./clients.mjs";
import { dayEntries } from "./deliver.mjs";
import { NeedsSetup, listFor, makeDoc, periodName, resolvePeriod } from "./paperwork.mjs";
import { AccountError, account, call, planToken } from "./account.mjs";
import { sync } from "./sync.mjs";

export { periodName };
const safe = (s) => String(s).replace(/[^\w.-]/g, "_");
export const outRoot = () => process.env.WORKSTAMP_OUT || join(homedir(), "Workstamp");

function save(name, doc, files) {
  const dir = join(outRoot(), safe(name), doc);
  mkdirSync(dir, { recursive: true });
  for (const [f, data] of files) writeFileSync(join(dir, f), data);
  return files.map(([f]) => join(dir, f));
}

async function paidToken() {
  try { return (await planToken()).token; } catch (e) { if (e instanceof AccountError) return null; throw e; }
}

export function localEntries(name, all = clients()) {
  return sessions().filter((s) => clientOf(s.cwd, all) === name && s.chain.ok).flatMap((s) => dayEntries(s, summaryOf(s)));
}

export async function make(name, doc, spec = "current", { email = false, toClient = false, now = new Date(), log = console.log } = {}) {
  const all = clients();
  const c = all[name];
  const token = await paidToken();
  if ((email || toClient) && !token) throw new AccountError("Emailing needs Workstamp Professional. See: workstamp plan");
  if (token) {
    await sync();
    const out = await call("POST", "/api/make", { client: name, doc, period: spec, email, toClient }, token);
    if (!out.files.length) return log(`${name}: no work recorded in ${periodName(out.period)}.`);
    for (const p of save(name, doc, out.files.map((f) => [f.name, Buffer.from(f.data, "base64")]))) log(p);
    if (email) log(`emailed to ${account().email}`);
    if (toClient) log(`sent to ${c.email}, with you copied`);
    return;
  }
  let period, out;
  const me = profile();
  try {
    period = resolvePeriod(c, doc, spec, now);
    out = makeDoc({ name, c, me, contractor: { name: me.from || "" }, doc, period, list: listFor({ raw: localEntries(name, all), edits: adjustments(), manual: manual(), name, period }), now });
  } catch (e) { if (e instanceof NeedsSetup) throw new AccountError(e.message); throw e; }
  writeProfile(me); // invoice numbers
  if (out.empty) return log(`${name}: no work recorded in ${periodName(period)}.`);
  for (const p of save(name, doc, out.files)) log(p);
}

export { resolvePeriod };
