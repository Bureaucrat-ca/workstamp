// Each computer keeps only its own clients' data (decided 2026-12-14). A work laptop kept another
// client's sessions, hours, invoices and names, where the employer's IT could see them.
//
//   Its own clients: the clients of its own sessions (lib/book.mjs: clientFor, or the invoice a
//     session is on), its own answer (config.computers[its device id]) and the rules of folders it
//     recorded in. Several: only the clients its sessions are for. No sessions and no answer: none.
//   It keeps, for those only: clients, manual entries, changes to entries (its own sessions', or
//     chosen for its clients), choices (its own sessions', its folders' rules, and its clients'),
//     its own computer's answer, documents and deliveries, and the status line's figures.
//   The account keeps everything. What a computer sends back can't remove what it doesn't hold:
//     for clients, manual entries and changes, its copy decides only the ones it held after its last
//     sync (mergeHeld); the account's stay for every other one. The helper merges that before
//     sending, and sends `held` so the account merges it again against its own latest copy.
//     Choices and computers' answers were already merged per item, the newest winning.
import { clientFor, isFolderRule, learned } from "./book.mjs";
import { invoicedClients } from "./invoiced.mjs";

// The parts of the settings kept per client, by name or key.
export const PARTS = ["clients", "manual", "adjustments"];

const has = (o, k) => o != null && Object.hasOwn(o, k);
const pick = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(f));
const sessionOf = (key) => key.split("|")[0];

// own: this computer's sessions, [{ id, place }]. A Set of client names.
export function scopeOf({ own, assignments = {}, computers = {}, device, documents = [] }) {
  const out = new Set();
  const add = (c) => { if (typeof c === "string") out.add(c); };
  const mine = device ? computers[device] : undefined;
  if (mine && !mine.several) add(mine.client);
  const places = new Set(own.map((s) => s.place).filter(Boolean));
  for (const [k, a] of Object.entries(assignments)) if (isFolderRule(k) && places.has(a.place)) add(a.client);
  const known = learned(assignments), invoiced = invoicedClients(documents);
  for (const s of own) add(invoiced.get(s.id) ?? clientFor(s.id, s.place, assignments, known, mine).client);
  return out;
}

// What this computer keeps of the account's settings (scope: scopeOf's).
export function keepOnly(config, scope, { own, device }) {
  const ids = new Set(own.map((s) => s.id)), places = new Set(own.map((s) => s.place).filter(Boolean));
  const chosen = config.assignments || {};
  return {
    clients: pick(config.clients, ([n]) => scope.has(n)),
    manual: pick(config.manual, ([, m]) => scope.has(m?.client)),
    adjustments: pick(config.adjustments, ([k]) => ids.has(sessionOf(k)) || scope.has(chosen[sessionOf(k)]?.client)),
    assignments: pick(chosen, ([k, a]) => (isFolderRule(k) ? places.has(a.place) : ids.has(k)) || scope.has(a.client)),
    computers: pick(config.computers, ([id]) => id === device),
  };
}

// The names or keys of what a computer holds, per part.
export const heldOf = (config) => Object.fromEntries(PARTS.map((p) => [p, Object.keys(config[p] || {})]));

// One part of the settings, as a computer sends it. Clients, edits and work added by hand are
// changed on the account (the app, the MCP server), never on a computer, whose copy may be old: the
// account's stay as they are. A computer only adds what it made itself (a client named in assign):
// one the account doesn't have and this computer didn't hold (held, then gone: removed there).
// Payment details are never synced (server/payment.mjs): none is ever taken from a computer's copy.
const NOT_SYNCED = (v) => { if (!v || typeof v !== "object" || Array.isArray(v)) return v; const { payment, paymentMethods, ...rest } = v; return rest; };
export function mergeHeld(account = {}, mine = {}, held = []) {
  const out = { ...account }, own = new Set(held);
  for (const [k, v] of Object.entries(mine)) if (!own.has(k) && !has(account, k)) out[k] = NOT_SYNCED(v);
  return out;
}
