// Settings, one area for every account. Professional: Business (GET/PATCH /v1/settings, and
// Payment: site/ws/pay.js) and Preferences (hide amounts). Every account, with or without a plan: Account & plan (GET
// /api/plan, Stripe's checkout and portal, sign out here or everywhere), Connections (apps
// signed in to the MCP server, API keys) and Data & privacy (export, chat backups, the record
// key's recovery code, deleting the account). Account actions use the site session (/api).
import { $, el, api, call, me, local, session, showErr, say, blankNull, dayLong, day, watch, saved } from "/ws/core.js";
import { rows, readRows, localeOptions, addressFields } from "/ws/forms.js";
import { yourDefaults } from "/ws/clients.js";
import { chatBackups } from "/chats.js";
import { showPayment } from "/ws/pay.js";

const loaded = new Set();
// section "index": the list of sections alone (#settings on a phone).
export function show(section) {
  $("set-back").closest("[data-view]").dataset.at = section;
  for (const a of document.querySelectorAll("[data-set]")) a.dataset.set === section ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  for (const p of document.querySelectorAll("[data-set-panel]")) p.hidden = p.dataset.setPanel !== section;
  showErr($("err"));
  ({ business: () => { loadBusiness(); showPayment(); }, preferences: loadBusiness, account: loadAccount, connections: loadConnections, data: loadData })[section]?.();
}

// --- Business and preferences ------------------------------------------------------------------------
async function loadBusiness() {
  const f = $("s-biz");
  try {
    const s = await call("GET", "/v1/settings");
    yourDefaults(s);
    for (const k of ["name", "email", "phone", "currency", "paymentTermsDays", "notes"]) f.elements[k].value = s[k] ?? "";
    showAddress(s.address);
    localeOptions(f.elements.locale, s.locale, "Canadian English (default)");
    for (const box of f.querySelectorAll("[data-rows]")) rows(box, box.dataset.rows, s[box.dataset.rows]);
    $("s-hide").checked = !!s.hideAmounts;
    $("s-keepchats").checked = !!s.keepChats;
  } catch (e) { showErr(f.querySelector(".err"), e); }
}
// Your address's fields (site/ws/forms.js: addressFields), there before the settings are read.
let address;
const showAddress = (a) => { address = addressFields("s", a); $("s-address").replaceChildren(address.box); };
showAddress();
// Saves a form's fields: its .status says Saved., its .err what went wrong.
function saving(form, body) {
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const out = form.querySelector(".err"), status = form.querySelector(".status");
    showErr(out); say(status);
    const go = form.querySelector("button:not([type=button])");
    go.disabled = true;
    try { const s = await call("PATCH", "/v1/settings", body(form)); if (form.id === "s-biz") showAddress(s.address); me.name = s.name || null; me.hide = !!s.hideAmounts; yourDefaults(s); dispatchEvent(new Event("ws-identity")); saved(form); say(status, "Saved."); } catch (e) { showErr(out, e); }
    go.disabled = false;
  });
  watch(form);
}
saving($("s-biz"), (f) => {
  const v = (k) => blankNull(f.elements[k].value.trim());
  const body = { name: v("name"), email: v("email"), phone: v("phone"), address: address.read(), currency: v("currency")?.toUpperCase() ?? null, paymentTermsDays: v("paymentTermsDays") == null ? null : Number(v("paymentTermsDays")), notes: v("notes"), locale: v("locale") };
  for (const box of f.querySelectorAll("[data-rows]")) body[box.dataset.rows] = readRows(box, box.dataset.rows);
  return body;
});
saving($("s-prefs"), () => ({ hideAmounts: $("s-hide").checked }));
// Theme: this device only, applied as soon as it's picked (site/theme.js), from Settings or the
// account menu; each shows what the other picked.
function showTheme() {
  const t = window.wsTheme.get();
  for (const r of document.querySelectorAll("#s-theme input")) r.checked = r.value === t;
  for (const b of document.querySelectorAll("[data-theme]")) b.setAttribute("aria-pressed", String(b.dataset.theme === t));
}
const pickTheme = (t) => { window.wsTheme.set(t); showTheme(); };
for (const r of document.querySelectorAll("#s-theme input")) r.addEventListener("change", () => pickTheme(r.value));
for (const b of document.querySelectorAll("[data-theme]")) b.addEventListener("click", () => pickTheme(b.dataset.theme));
showTheme();
saving($("s-keep"), () => ({ keepChats: $("s-keepchats").checked }));

// --- Account & plan ---------------------------------------------------------------------------------
const err = (x) => { showErr($("err"), x); if (x) $("err").scrollIntoView({ block: "nearest" }); };
async function loadAccount() {
  $("who").textContent = me.email;
  const active = !!me.plan;
  $("plan-title").textContent = active ? "Workstub Professional" : "Plan";
  $("plan-text").replaceChildren(...(active ? ["Active until ", el("span", { className: "nw", textContent: dayLong(me.until) })] : []));
  $("plan-text").hidden = !active;
  $("plan-badge").hidden = !active;
  $("buy").hidden = active;
  $("manage").hidden = !active;
}
$("manage").addEventListener("click", async () => { err(); try { location.href = (await api("POST", "/api/portal")).url; } catch (x) { err(x); } });
$("out-all").addEventListener("click", async () => {
  if (!confirm("Sign out every browser, computer and app from your account? They must sign in again.")) return;
  err();
  try { await api("POST", "/api/logout", { everywhere: true }); leave("Signed out everywhere. Computers and apps sign in again to keep syncing."); } catch (x) { err(x); }
});
// Off this account, to the sign-in page with a word about why.
function leave(message) {
  local.set("ws-session", null); local.set("ws-plan", null);
  session.set("ws-signin-msg", message);
  location.href = "/account";
}

// --- Connections ------------------------------------------------------------------------------------
// A row: a name, facts under it (each kept on one line), and its button.
const item = (title, facts, button) => el("li", {}, el("span", {}, el("b", { textContent: title }), el("small", {}, ...facts.flatMap((f, i) => [i ? " · " : "", el("span", { className: "nw", textContent: f })]))), button);
async function loadConnections() {
  err();
  try { await Promise.all([listConnections(), listKeys()]); } catch (x) { err(x); }
}
async function listConnections() {
  const { connections } = await api("GET", "/api/connections");
  $("conn-list").replaceChildren(...(connections.length ? connections.map((c) => {
    const b = el("button", { type: "button", className: "btn-sm", textContent: "Remove" });
    b.setAttribute("aria-label", `Remove ${c.name || "this app"}`);
    b.addEventListener("click", async () => { if (!confirm(`Remove "${c.name || "this app"}"? It stops working now.`)) return; err(); try { await api("DELETE", "/api/connections/" + c.id); listConnections(); } catch (x) { err(x); } });
    return item(`${c.name || "An app"}${c.host ? ` (${c.host})` : ""}`, [`Since ${day(c.since)}`, `last used ${day(c.used)}`], b);
  }) : [el("li", { className: "muted", textContent: "None." })]));
}
async function listKeys() {
  const { keys } = await api("GET", "/api/apikeys");
  $("key-list").replaceChildren(...(keys.length ? keys.map((k) => {
    const b = el("button", { type: "button", className: "btn-sm", textContent: "Delete" });
    b.setAttribute("aria-label", `Delete the key ${k.name}`);
    b.addEventListener("click", async () => { if (!confirm(`Delete the key "${k.name}"? Anything using it stops working.`)) return; err(); try { await api("DELETE", "/api/apikeys/" + k.id); listKeys(); } catch (x) { err(x); } });
    return item(k.name, [`Made ${day(k.created)}`], b);
  }) : [el("li", { className: "muted", textContent: "No keys." })]));
}
// A new key is shown once, here, until Done; never kept in the page's address or storage.
$("key-new").addEventListener("submit", async (e) => {
  e.preventDefault(); err();
  try { const k = await api("POST", "/api/apikeys", { name: $("key-name").value }); $("key-value").textContent = k.key; $("key-made").hidden = false; $("key-name").value = ""; listKeys(); } catch (x) { err(x); }
});
$("key-done").addEventListener("click", () => { $("key-value").textContent = ""; $("key-made").hidden = true; });

// --- Data & privacy -----------------------------------------------------------------------------------
async function loadData() {
  if (me.pro) loadBusiness();
  if (!loaded.has("chats")) { loaded.add("chats"); reloadChats = chatBackups($("chat-list"), call); } else reloadChats();
}
let reloadChats = () => {};
$("export").addEventListener("click", async () => {
  err();
  try {
    const a = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify(await api("GET", "/api/account/export"), null, 2)], { type: "application/json" })), download: "workstub-data.json" });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (x) { err(x); }
});
$("del").addEventListener("click", () => { $("del-form").hidden = false; $("del").hidden = true; $("del-email").focus(); });
$("del-form").addEventListener("submit", async (e) => {
  e.preventDefault(); showErr($("del-err"));
  try { await api("POST", "/api/account/delete", { confirm: $("del-email").value }); leave("Your account and everything we held for it are deleted."); } catch (x) { showErr($("del-err"), x); }
});
