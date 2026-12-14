// What every screen of the app (site/app.html) shares: the account it is signed in to, calls to
// the API, building elements, and how dates, hours and money are written.
export const $ = (id) => document.getElementById(id);
export const el = (tag, { dataset, ...props } = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); Object.assign(e.dataset, dataset); e.append(...kids.flat().filter((k) => k != null && k !== false)); return e; };
export const store = (s) => ({ get: (k) => { try { return s.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? s.removeItem(k) : s.setItem(k, v); } catch {} } });
export const local = store(globalThis.localStorage), session = store(globalThis.sessionStorage);
export const enc = encodeURIComponent;

// The signed-in account: its site session (for /api: plan, keys, export, delete), its plan token
// when it has Workstub Professional (for /v1, as the app always used), and who it is.
export const me = { session: null, token: null, plan: null, email: null, until: null, name: null, pro: false };

// Back to the sign-in page, which returns here (next) once signed in again.
export function signInAgain(message) {
  if (message) session.set("ws-signin-msg", message);
  local.set("ws-session", null); local.set("ws-plan", null);
  location.replace("/account?next=" + enc(location.pathname + location.search + location.hash));
}

async function request(method, path, body, bearer) {
  const res = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: "Bearer " + bearer } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (out.signIn) { signInAgain(out.error); throw new Error(out.error || "Sign in again."); }
  if (!res.ok) throw Object.assign(new Error(out.error || "Something went wrong."), { status: res.status });
  return out;
}
// /v1 (the account's book): the plan token with Professional, else the session.
export const call = (method, path, body) => request(method, path, body, me.token || me.session);
// /api (the account itself): always the site session.
export const api = (method, path, body) => request(method, path, body, me.session);

export const showErr = (node, e) => { node.textContent = e ? e.message || String(e) : ""; };
export const say = (node, text) => { node.textContent = text || ""; };

// --- Dates ----------------------------------------------------------------------------------------
export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = new Date();
export const monthStart = iso(new Date(today.getFullYear(), today.getMonth(), 1));
export const monthEnd = iso(new Date(today.getFullYear(), today.getMonth() + 1, 0));
const asDate = (d) => new Date(`${d.slice(0, 10)}T12:00:00`);
// "Dec 10"; the year too when it isn't this one.
export const day = (d) => (d ? asDate(d).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.slice(0, 4) !== String(today.getFullYear()) ? { year: "numeric" } : {}) }) : "");
export const dayLong = (d) => (d ? new Date(d).toLocaleDateString(undefined, { dateStyle: "medium" }) : "");
// A range of days, short: "Dec 1–31", "Nov 16 – Dec 2".
export function span(from, to) {
  if (!from || !to) return "";
  if (from === to) return day(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${day(from)}–${Number(to.slice(8, 10))}`;
  return `${day(from)} – ${day(to)}`;
}
// A billing cycle as people say it: "December", "Week of Dec 7", "Dec 1–14".
export const cycleName = ({ kind, from, to }) => (kind === "month" || kind === "off" ? asDate(from).toLocaleDateString(undefined, { month: "long" }) : kind === "week" ? `Week of ${day(from)}` : span(from, to));

// --- Hours and money ------------------------------------------------------------------------------
// Recorded time as a duration (1h 08m); billed hours as a decimal (1.25 h): never confused.
export const dur = (h) => { if (h == null) return ""; const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };
export const hrs = (h) => (h == null ? "" : `${Number(h).toFixed(2)} h`);
export const money = (n, cur) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: cur }).format(n); } catch { return `${n.toFixed(2)} ${cur}`; } };
// With the currency's code after a plain symbol: $775.00 CAD, $213.75 USD (never US$… USD).
export const moneyCode = (n, cur) => { try { return `${new Intl.NumberFormat(undefined, { style: "currency", currency: cur, currencyDisplay: "narrowSymbol" }).format(n)} ${cur}`; } catch { return `${n.toFixed(2)} ${cur}`; } };
// An amount, or •••• when amounts are hidden, or null when there is none (no rate).
export const amount = (n, cur, hidden) => (hidden ? "••••" : n == null ? null : money(n, cur));
export const blankNull = (v) => (v === "" ? null : v);
export const initials = (name) => (name || "").split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "W";

// --- Clients, shared by every screen ---------------------------------------------------------------
export const clients = [];
export async function loadClients() {
  const list = (await call("GET", "/v1/clients")).clients.sort((a, b) => a.name.localeCompare(b.name));
  clients.splice(0, clients.length, ...list);
  // Every client list on the page: data-clients="all" adds All and Unassigned, "any" adds All.
  for (const sel of document.querySelectorAll("select[data-clients]")) {
    const keep = sel.value;
    sel.replaceChildren(...(sel.dataset.clients ? [el("option", { value: "", textContent: "All clients" })] : []), ...clients.map((c) => el("option", { value: c.name, textContent: c.name })), ...(sel.dataset.clients === "all" ? [el("option", { value: "none", textContent: "Unassigned" })] : []));
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  }
  return clients;
}

// A file from the API ({ name, type, data: base64 }), saved by the browser.
export function download({ name, type, data }) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = el("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// Icons (Lucide, ISC License), drawn inline.
const ICONS = {
  overview: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  work: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  documents: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h8M8 17h5"/>',
  clients: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
};
export const icon = (name) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "i"); s.setAttribute("aria-hidden", "true"); s.innerHTML = ICONS[name]; return s; };

// Resend documents: the client's timesheet, work report and invoice for these dates, made again
// with every change since (the invoice keeps its number), emailed to you only (POST
// /v1/documents, send: "me"), once you say yes.
export function resendButton(client, from, to, done, fail) {
  const b = el("button", { type: "button", className: "btn-sm", textContent: "Resend" });
  b.setAttribute("aria-label", `Resend documents, ${client}, ${from} to ${to}`);
  b.addEventListener("click", async () => {
    if (!confirm(`Make ${client}'s documents for ${from} to ${to} again, with your changes, and email them to ${me.email}?`)) return;
    b.disabled = true;
    try { const { document: d } = await call("POST", "/v1/documents", { client, from, to, send: "me" }); done(`Emailed to ${d.sent.to}`); } catch (e) { fail(e); }
    b.disabled = false;
  });
  return b;
}
