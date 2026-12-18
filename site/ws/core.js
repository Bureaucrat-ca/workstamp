// What every screen of the app (site/app.html) shares: the account it is signed in to, calls to
// the API, building elements, and how dates, hours and money are written.
export const $ = (id) => document.getElementById(id);
export const el = (tag, { dataset, ...props } = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); Object.assign(e.dataset, dataset); e.append(...kids.flat().filter((k) => k != null && k !== false)); return e; };
export const store = (s) => ({ get: (k) => { try { return s.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? s.removeItem(k) : s.setItem(k, v); } catch {} } });
export const local = store(globalThis.localStorage), session = store(globalThis.sessionStorage);
export const enc = encodeURIComponent;

// The signed-in account: its site session (for /api: plan, keys, export, delete), its plan token
// when it has Workstub Professional (for /v1, as the app always used), and who it is.
export const me = { session: null, token: null, plan: null, email: null, until: null, name: null, pro: false, computers: 0 };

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
  if (!res.ok) {
    dispatchEvent(new CustomEvent("ws-error", { detail: out.error || `${res.status}` })); // the last error, for a problem report (problem.js)
    throw Object.assign(new Error(out.error || "Something went wrong."), { status: res.status, reauth: !!out.reauth });
  }
  return out;
}
// /v1 (the account's book): the plan token with Professional, else the session.
export const call = (method, path, body) => request(method, path, body, me.token || me.session);
// /api (the account itself): always the site session.
export const api = (method, path, body) => request(method, path, body, me.session);
// A change that needs a recent sign-in (payment details): the site session; when the server asks
// (reauth), Google's sign-in runs again here, then the change is sent once more.
export async function fresh(method, path, body) {
  try { return await request(method, path, body, me.session); } catch (e) {
    if (!e.reauth) throw e;
    await signInHere(e.message);
    return request(method, path, body, me.session);
  }
}

// Google's sign-in, in a dialog over the page: the new session replaces this one (the same
// account only). Without Google (no client id), the sign-in page, which comes back here.
const tokenEmail = (t) => { try { return JSON.parse(atob(t.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))).email; } catch { return null; } };
async function signInHere(why) {
  const { googleClientId } = await request("GET", "/api/config");
  if (!googleClientId) { signInAgain(why); throw new Error(why); }
  if (!window.google?.accounts?.id) await new Promise((ok, fail) => document.head.append(Object.assign(document.createElement("script"), { src: "https://accounts.google.com/gsi/client", async: true, onload: ok, onerror: () => fail(new Error("Google's sign-in didn't load. Try again.")) })));
  const out = el("p", { className: "err", role: "alert" });
  const button = el("div", { className: "google" });
  const cancel = el("button", { type: "button", className: "btn-sm", textContent: "Cancel" });
  const box = el("dialog", { className: "reauth" }, el("h2", { textContent: "Sign in again" }), el("p", { className: "small muted", textContent: why || "To be sure it's you." }), button, out, el("div", { className: "acts" }, cancel));
  document.body.append(box);
  box.showModal();
  try {
    return await new Promise((ok, fail) => {
      cancel.addEventListener("click", () => fail(new Error("Not saved: sign in again to save it.")));
      box.addEventListener("cancel", () => fail(new Error("Not saved: sign in again to save it.")));
      window.google.accounts.id.initialize({ client_id: googleClientId, callback: async (r) => {
        showErr(out);
        try {
          const { session: s } = await request("POST", "/api/login/google", { credential: r.credential });
          if (tokenEmail(s)?.toLowerCase() !== me.email?.toLowerCase()) throw new Error(`Sign in as ${me.email}.`);
          me.session = s; local.set("ws-session", s);
          ok();
        } catch (x) { showErr(out, x); }
      } });
      window.google.accounts.id.renderButton(button, { theme: "outline", size: "large", text: "signin_with", width: 280 });
    });
  } finally { box.close(); box.remove(); }
}

export const showErr = (node, e) => { node.textContent = e ? e.message || String(e) : ""; };
export const say = (node, text) => { node.textContent = text || ""; };

// --- Changes not saved -----------------------------------------------------------------------------
// A form edited and not saved yet: leaving its screen (another route, a reload, closing the tab)
// asks first. watch(form) after it's filled in; saved(form) once its changes are kept.
let unsaved = null;
export function watch(form) {
  const mark = () => { unsaved = form; };
  form.addEventListener("input", mark);
  form.addEventListener("click", (ev) => { if (ev.target.closest(".del")) mark(); });
}
export const saved = (form) => { if (!form || unsaved === form) unsaved = null; };
// True when it's fine to leave: nothing unsaved, or the person said so.
export function mayLeave() {
  if (!unsaved?.isConnected || unsaved.closest("[data-view]")?.hidden) return (unsaved = null), true;
  if (!confirm("Leave without saving your changes?")) return false;
  unsaved = null;
  return true;
}
addEventListener("beforeunload", (ev) => { if (unsaved?.isConnected && !unsaved.closest("[data-view]")?.hidden) ev.preventDefault(); });

// --- Dates ----------------------------------------------------------------------------------------
export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = new Date();
export const monthStart = iso(new Date(today.getFullYear(), today.getMonth(), 1));
export const monthEnd = iso(new Date(today.getFullYear(), today.getMonth() + 1, 0));
export { day, dayLong, span, cycleName, time, money, LOCALE } from "/ws/format.js";
import { money, hours } from "/ws/format.js";

// --- Hours and money ------------------------------------------------------------------------------
// Hours, recorded or billed, as site/ws/format.js writes them (1.25 h); blank for none.
export const hrs = (h) => (h == null ? "" : hours(h));
// An entry's hours, where a few seconds (ms > 0, under 0.005 h) read "< 0.01 h", not "0.00 h".
export const hrsOf = (h, ms) => (h == null ? "" : ms > 0 && Math.round(h * 100) === 0 ? `< ${hours(0.01)}` : hours(h));
// An entry's recorded ms, and what it bills of them: none when not billable or hours you set.
export const recMs = (e) => e.recordedMs ?? 0;
export const billMs = (e) => (!e.billable || e.edited?.includes("hours") ? 0 : recMs(e) - (e.sharedMs ?? 0));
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
  verify: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
};
export const icon = (name) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "i"); s.setAttribute("aria-hidden", "true"); s.innerHTML = ICONS[name]; return s; };

// Resend documents: the client's timesheet and invoice for these dates, made again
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
