// The Workstub app at workstub.dev/app: one page, one shell, a screen per #route.
//   Professional: #overview, #overview/analytics[/earnings|time|clients] (also the old #numbers),
//     #work, #work/assign (at the sessions to assign), #entry/<key>, #documents, #make, #clients,
//     #clients/<name>, #clients/<name>/rate (at the rate),
//     #settings/<business|account|connections|data|preferences> (#settings alone: the index of
//     them on a phone, Business on a desktop).
//   Free: #home and #settings/<account|connections|data>; the workspace's routes lead home.
// It works over the API (lib/api.mjs) with the plan token got at sign-in (/v1, Professional) or
// the site session (/api, and /v1 for free accounts). Signed out, it sends you to /account, which
// brings you back to the same route. The old /account page's controls live in #settings.
import { $, el, me, api, call, local, session, loadClients, icon, initials, signInAgain, mayLeave } from "/ws/core.js";
import * as overview from "/ws/overview.js";
import * as analysis from "/ws/analysis.js";
import * as work from "/ws/work.js";
import * as docs from "/ws/docs.js";
import * as clientsView from "/ws/clients.js";
import * as settings from "/ws/settings.js";
import * as home from "/ws/home.js";
import * as problem from "/ws/problem.js";

const PRO_ONLY = new Set(["overview", "analytics", "work", "entry", "documents", "make", "clients", "client"]);
const SETTINGS = ["business", "account", "connections", "data", "preferences"];
const PRO_SETTINGS = new Set(["business"]);
const NAV = { analytics: "overview", entry: "work", make: "documents", client: "clients" };
const TITLE = { home: "Home", overview: "Overview", analytics: "Analytics", work: "Work log", entry: "Work log", documents: "Documents", make: "Create documents", clients: "Clients", client: "Clients", settings: "Settings" };
const SET_TITLE = { index: "Settings", business: "Business", account: "Account & plan", connections: "Connections", data: "Data & privacy", preferences: "Preferences" };
const SHOW = { home: home.show, overview: overview.show, analytics: analysis.show, work: work.show, entry: work.showEntry, documents: docs.showHistory, make: docs.showMake, clients: clientsView.showList, client: clientsView.showClient, settings: settings.show };

// "#clients/Alderbrook%20Market/rate" -> { name: "client", arg: "Alderbrook Market", at: "rate" }
// (names are encoded, and a client's name never holds a slash).
function parse(hash) {
  const [name = "", ...rest] = hash.replace(/^#/, "").split("/");
  const at = name === "clients" && rest.length === 2 && rest[1] === "rate" ? rest.pop() : null;
  let arg = rest.length ? rest.join("/") : null;
  try { arg = arg && decodeURIComponent(arg); } catch {}
  return { name: name === "clients" && arg ? "client" : name, arg, at };
}
const VIEWS = ["earnings", "time", "clients"];

// Which screen a route shows, for this account (an entitlement guard: free accounts get home
// and the account's settings, never the Professional workspace).
// narrow: a phone's or tablet's layout, where #settings alone is the index of its sections.
export function resolve(hash, pro, narrow = false) {
  let { name, arg, at } = parse(hash);
  if (name === "numbers" || (name === "overview" && /^analytics(\/|$)/.test(arg || ""))) { name = "analytics"; arg = arg?.split("/")[1]; arg = VIEWS.includes(arg) ? arg : "earnings"; }
  if (name === "") name = pro ? "overview" : "home";
  if (name === "home" && pro) name = "overview";
  if (!SHOW[name]) name = pro ? "overview" : "home";
  if (!pro && PRO_ONLY.has(name)) name = "home";
  if (name === "settings") {
    if (!arg && narrow) arg = "index";
    else if (!SETTINGS.includes(arg)) arg = pro ? "business" : "account";
    if (!pro && PRO_SETTINGS.has(arg)) arg = "account";
  }
  return { name, arg, at };
}

let shown = null;
function route() {
  // Changes not saved on the screen being left: asked first; staying puts the address back.
  if (shown !== null && shown !== location.hash && !mayLeave()) return history.replaceState(null, "", shown || location.pathname + location.search);
  const { name, arg, at } = resolve(location.hash, me.pro, matchMedia("(max-width:860px)").matches);
  // The address says where you are: a workspace route on a free account is home, and Settings
  // names its section.
  if (name === "home" && location.hash && location.hash !== "#home") history.replaceState(null, "", "#home");
  else if (name === "analytics" && location.hash !== `#overview/analytics/${arg}` && !(arg === "earnings" && location.hash === "#overview/analytics")) history.replaceState(null, "", arg === "earnings" ? "#overview/analytics" : `#overview/analytics/${arg}`);
  else if (name === "settings" && arg !== "index" && location.hash !== `#settings/${arg}`) history.replaceState(null, "", `#settings/${arg}`);
  for (const v of document.querySelectorAll("[data-view]")) v.hidden = v.dataset.view !== name;
  const nav = NAV[name] || name;
  for (const a of document.querySelectorAll("[data-route]")) a.dataset.route === nav ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  const title = name === "settings" ? SET_TITLE[arg] : TITLE[name];
  $("crumb").textContent = title;
  document.title = `${title} · Workstub`;
  // A new screen starts at the top; Analytics' views and the Work log's days keep the place.
  if (shown !== location.hash && !(name === "analytics" && shown?.startsWith("#overview/analytics")) && !(name === "work" && /^#work(\/|$)/.test(shown || ""))) scrollTo(0, 0);
  shown = location.hash;
  SHOW[name](arg, at);
}

// The account's name, plan and initials wherever the shell shows them.
function identity() {
  const name = me.name || me.email;
  for (const e of document.querySelectorAll("[data-name]")) e.textContent = name;
  for (const e of document.querySelectorAll("[data-email]")) e.textContent = me.email;
  // The plan's name for Professional; nothing for an account without one (no "Free" label).
  for (const e of document.querySelectorAll("[data-plan-name]")) { e.textContent = me.pro ? "Professional" : ""; e.hidden = !me.pro; }
  for (const e of document.querySelectorAll("[data-initials]")) e.textContent = initials(me.name || me.email);
}

addEventListener("ws-identity", identity);

// Sign out (this browser) and start Professional (Stripe's checkout), from wherever they appear.
document.addEventListener("click", async (ev) => {
  const out = ev.target.closest("[data-signout]");
  if (out) {
    try { await api("POST", "/api/logout"); } catch {}
    local.set("ws-session", null); local.set("ws-plan", null);
    session.set("ws-signin-msg", "Signed out.");
    location.href = "/account";
    return;
  }
  const buy = ev.target.closest("[data-plan]");
  if (buy) {
    const err = buy.closest("[data-view]")?.dataset.view === "home" ? $("p-err") : $("err");
    err.textContent = "";
    buy.disabled = true;
    try { window.wsTrack?.("checkout_start", { plan: buy.dataset.plan }); location.href = (await api("POST", "/api/checkout", { plan: "pro" })).url; }
    catch (x) { err.textContent = x.message; buy.disabled = false; }
  }
});

async function start() {
  me.session = local.get("ws-session");
  if (!me.session) return signInAgain();
  let p;
  try { p = await api("GET", "/api/plan"); } catch (e) { return signInAgain(e.message); }
  Object.assign(me, { email: p.email, plan: p.plan || null, until: p.end || p.until || null, token: p.token || null, pro: !!p.token });
  local.set("ws-plan", me.pro ? "pro" : "free");
  document.documentElement.classList.toggle("pro", me.pro);
  for (const e of document.querySelectorAll("[data-pro]")) e.hidden = !me.pro;
  for (const e of document.querySelectorAll("[data-free]")) e.hidden = me.pro;
  $("connect-card").hidden = p.computers > 0;
  me.computers = p.computers ?? 0;
  for (const a of document.querySelectorAll("[data-icon]")) a.prepend(icon(a.dataset.icon));
  try { const s = await call("GET", "/v1/settings"); me.name = s.name || null; me.hide = !!s.hideAmounts; clientsView.yourDefaults(s); } catch {}
  identity();
  // Back from Stripe's checkout (/account?paid=1 sends here): counted once, then forgotten.
  if (/[?&]paid=1/.test(location.search)) { if (me.plan) window.wsTrack?.("plan_active", { plan: me.plan }); history.replaceState(null, "", "/app#settings/account"); }
  $("shell").hidden = false;
  try { await loadClients(); } catch {}
  if (me.pro) work.fromLink();
  route();
  addEventListener("hashchange", route);
  problem.fromLink();
}
start();
