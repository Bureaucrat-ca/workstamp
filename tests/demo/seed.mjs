// Puts the demo workspace (tests/demo/dataset.mjs) into a fake server (server/dev.mjs --fake),
// through the real recorder, helper and API: a made-up contractor, Sam Rivera, on Professional,
// with the month's sessions recorded on one computer, its folders assigned, work added by hand,
// and their own projects not billable. Only ever a fake server: never a real account.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { accountApi, signIn, startPlan } from "../blackbox/harness.mjs";
import { CLIENTS, FOLDERS, demo } from "./dataset.mjs";

const SAMPLE = fileURLToPath(new URL("../sample.mjs", import.meta.url));
export const DEMO_EMAIL = "sam.rivera@example.com";

// server: startServer(); u: user(server). -> the dataset as seeded.
export async function seedDemo(server, u, { month, through } = {}) {
  const d = demo(month, { through });
  const sessions = d.sessions.map((s) => { const cwd = u.work(s.folder); return { agent: s.agent, id: s.id, cwd, start: s.start, minutes: s.minutes, files: s.files.map((f) => join(cwd, f)), summary: s.summary }; });
  const r = spawnSync("node", ["--input-type=module", "-e", `import { recordSession } from ${JSON.stringify(SAMPLE)}; for (const s of JSON.parse(process.env.DEMO_SESSIONS)) recordSession(s);`], { env: { ...u.env, DEMO_SESSIONS: JSON.stringify(sessions) }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  await signIn(server, u, DEMO_EMAIL);
  const api = accountApi(server, u), ok = async (...a) => { const res = await api(...a); if (res.status !== 200) throw new Error(`${a[0]} ${a[1]}: ${res.status} ${JSON.stringify(res.body)}`); return res.body; };
  await ok("PATCH", "/v1/settings", { name: "Sam Rivera", email: DEMO_EMAIL, currency: "CAD" });
  for (const [name, c] of Object.entries(CLIENTS)) await ok("PUT", `/v1/clients/${encodeURIComponent(name)}`, { ...(c.rate ? { rate: c.rate } : {}), ...(c.email ? { email: c.email } : {}) });
  for (const name of Object.keys(CLIENTS)) { const a = u.ws("assign", "--folder", name, "--cwd", u.work(FOLDERS[name])); if (a.code !== 0) throw new Error(a.out); }
  await startPlan(server, u);
  const s = u.ws("sync"); if (s.code !== 0) throw new Error(s.out);
  for (const m of d.manual) await ok("POST", "/v1/entries", m);
  const last = `${month}-${String(new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate()).padStart(2, "0")}`;
  const { entries } = await ok("GET", `/v1/entries?from=${month}-01&to=${last}`);
  for (const e of entries) if (e.client && CLIENTS[e.client]?.billable === false && e.billable) await ok("PATCH", `/v1/entries/${encodeURIComponent(e.key)}`, { billable: false });
  return d;
}
