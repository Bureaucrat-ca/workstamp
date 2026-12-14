// Accounts in the states the Overview and Analytics must handle, made the way a user makes them:
// sessions recorded by the recorder and synced by the helper, clients, work added by hand and
// documents through the API. Used by tests/blackbox/overview.test.mjs (every width, nothing sticks
// out) and tests/visual/ (screenshots compared with committed ones, on this computer only).
//
// Dates are relative to `now` (the server's clock): the current month, and the one before it.
// Each state signs in twice (the computer, then the site), and a server takes 20 sign-ins an hour
// from one address: seed at most PER_SERVER states on one server.
export const PER_SERVER = 8;
import { accountApi, signIn, siteSessionOf, startPlan, user } from "./harness.mjs";

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const LONG = "Alderbrook Community Market Cooperative and Regional Food Distribution Network";
const UNBROKEN = "Supercalifragilisticexpialidociousdevelopmentconsultancyincorporated";

// The states: what each holds. Every one is a Professional account.
export const STATES = {
  "no-work": "Signed in, no clients and no work yet",
  "one-session": "One client, one recorded session today",
  "manual-only": "Work added by hand only, no recorded sessions (8 h over 6 minutes would have read 8,000%)",
  mixed: "Recorded sessions and work added by hand",
  "multi-client": "Four clients: ready, invoiced, no work, no rate; a previous cycle; a session to assign",
  "multi-currency": "CAD, USD, EUR and JPY clients",
  huge: "Very large amounts (a rate of 1,000,000/h) and a long client name",
  "long-names": "80-character client names, one without spaces",
  "zero-billable": "Recorded work, none of it billable",
  "many-docs": "Many documents made",
  hidden: "Amounts hidden",
};

export async function seedState(server, name, { now = server.now() } = {}) {
  const today = new Date(now);
  const dayOf = (k, hour = 10) => new Date(today.getFullYear(), today.getMonth(), Math.min(k, today.getDate()), hour);
  const prevDay = (k) => new Date(today.getFullYear(), today.getMonth() - 1, k, 10);
  const u = user(server);
  const email = `${name}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const sessions = [];
  const rec = (id, client, start, minutes) => { u.record({ id, cwd: u.work(id), start, minutes, files: [`src/${id}.ts`] }); sessions.push([id, client]); };
  const recorded = {
    "one-session": () => rec("s1", "Alderbrook Market", dayOf(today.getDate(), 9), 75),
    mixed: () => { rec("m1", "Alderbrook Market", dayOf(1), 95); rec("m2", "Alderbrook Market", dayOf(3), 140); rec("m3", "Alderbrook Market", dayOf(8), 60); },
    "multi-client": () => { rec("a1", "Alderbrook Market", dayOf(2), 120); rec("a2", "Alderbrook Market", dayOf(5), 90); rec("f1", "Fernhill Dental", dayOf(4), 70); rec("p1", "Alderbrook Market", prevDay(20), 100); rec("q1", null, dayOf(3), 30); },
    "multi-currency": () => { rec("c1", "Alderbrook Market", dayOf(2), 120); rec("u1", "Northwind Studio", dayOf(3), 90); rec("e1", "Berliner Werkstatt", dayOf(4), 60); rec("j1", "Tanaka Shoten", dayOf(5), 150); },
    huge: () => rec("h1", LONG, dayOf(1), 600),
    "long-names": () => { rec("l1", LONG, dayOf(2), 80); rec("l2", UNBROKEN, dayOf(3), 50); },
    "zero-billable": () => { rec("z1", "Alderbrook Market", dayOf(2), 45); rec("z2", "Alderbrook Market", dayOf(4), 30); },
    "many-docs": () => { for (let k = 1; k <= 6; k++) rec(`d${k}`, "Alderbrook Market", prevDay(k * 4), 60); rec("d9", "Alderbrook Market", dayOf(2), 60); },
    hidden: () => { rec("x1", "Alderbrook Market", dayOf(2), 90); rec("x2", "Northwind Studio", dayOf(3), 60); },
  }[name];
  recorded?.();
  for (const [id, client] of sessions.filter(([, c]) => c)) { const r = u.ws("assign", `claude-code-${id}`, client); if (r.code) throw new Error(r.out); }
  const login = await signIn(server, u, email);
  if (login.code) throw new Error(login.out);
  const api = accountApi(server, u);
  const ok = async (method, path, body) => { const r = await api(method, path, body); if (r.status !== 200) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const client = (n, c) => ok("PUT", `/v1/clients/${encodeURIComponent(n)}`, c);
  const hand = (n, d, hours, description = "Planning call", extra = {}) => ok("POST", "/v1/entries", { client: n, date: isoOf(d), hours, description, ...extra });
  await ok("PATCH", "/v1/settings", { name: "Maya Lindqvist", currency: "CAD" });
  await startPlan(server, u);

  switch (name) {
    case "one-session": case "mixed": case "zero-billable": await client("Alderbrook Market", { rate: 120 }); break;
    case "manual-only":
      await client("Alderbrook Market", { rate: 120 });
      await hand("Alderbrook Market", dayOf(2), 8, "On-site workshop");
      await hand("Alderbrook Market", dayOf(4), 1.5, "Planning call");
      break;
    case "multi-client":
      await client("Alderbrook Market", { rate: 120 }); await client("Fernhill Dental", { rate: 110 });
      await client("Northwind Studio", { rate: 95, currency: "USD", cycle: "2weeks" }); await client("Cedar Bookkeeping", {});
      await hand("Cedar Bookkeeping", dayOf(3), 2, "Year-end call");
      break;
    case "multi-currency":
      await client("Alderbrook Market", { rate: 120 }); await client("Northwind Studio", { rate: 95, currency: "USD", cycle: "week" });
      await client("Berliner Werkstatt", { rate: 90, currency: "EUR" }); await client("Tanaka Shoten", { rate: 12000, currency: "JPY" });
      break;
    case "huge":
      await client(LONG, { rate: 1e6 });
      for (let k = 1; k <= Math.min(12, today.getDate()); k++) await hand(LONG, dayOf(k), 24, "Retainer");
      break;
    case "long-names": await client(LONG, { rate: 135.5 }); await client(UNBROKEN, { rate: 99, currency: "USD" }); break;
    case "many-docs": await client("Alderbrook Market", { rate: 120 }); break;
    case "hidden":
      await client("Alderbrook Market", { rate: 120 }); await client("Northwind Studio", { rate: 95, currency: "USD" });
      await ok("PATCH", "/v1/settings", { hideAmounts: true });
      break;
  }
  if (sessions.length) { const r = u.ws("sync"); if (r.code) throw new Error(r.out); }
  if (name === "mixed") await hand("Alderbrook Market", dayOf(5), 1, "Call with Jordan about the launch");
  if (name === "zero-billable") for (const e of (await ok("GET", `/v1/entries?from=${isoOf(dayOf(1))}&to=${isoOf(today)}`)).entries) await ok("PATCH", `/v1/entries/${encodeURIComponent(e.key)}`, { billable: false });
  if (name === "multi-client") {
    const f = isoOf(dayOf(1)), t = isoOf(dayOf(4));
    await ok("POST", "/v1/documents", { client: "Fernhill Dental", from: f, to: t, make: ["invoice"] });
  }
  if (name === "many-docs") for (let k = 1; k <= 6; k++) await ok("POST", "/v1/documents", { client: "Alderbrook Market", from: isoOf(prevDay(k * 4)), to: isoOf(prevDay(k * 4)), make: ["invoice"] });
  return { name, email, u, session: await siteSessionOf(server, u) };
}
