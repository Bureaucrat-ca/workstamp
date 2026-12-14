// The Workstub app at workstub.dev/app (Professional): your work, documents and settings, over
// the API (lib/api.mjs), with the plan token got with the account sign-in. Chat backups can also
// be listed and deleted on the account page, which needs no plan (site/chats.js).
import { chatBackups, deleteChat, listChats } from "/chats.js";
import { cycleCards, overall } from "/numbers.js";
const $ = (id) => document.getElementById(id);
const el = (tag, { dataset, ...props } = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); Object.assign(e.dataset, dataset); e.append(...kids.filter((k) => k != null)); return e; };
const store = (s) => ({ get: (k) => { try { return s.getItem(k); } catch { return null; } }, set: (k, v) => { try { s.setItem(k, v); } catch {} } });

let token = null;
let accountEmail = null; // who "Email to me" goes to

async function call(method, path, body, bearer = token) {
  const res = await fetch(path, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + bearer }, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || "Something went wrong.");
  return out;
}
const enc = encodeURIComponent;
const showErr = (node, e) => { node.textContent = e ? e.message || String(e) : ""; };

// --- Dates and numbers -----------------------------------------------------------------------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = new Date();
const monthStart = iso(new Date(today.getFullYear(), today.getMonth(), 1));
const monthEnd = iso(new Date(today.getFullYear(), today.getMonth() + 1, 0));
const hm = (h) => { if (h == null) return ""; const m = Math.round(h * 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const money = (n, cur) => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: cur }).format(n); } catch { return `${n.toFixed(2)} ${cur}`; } };
const blankNull = (v) => (v === "" ? null : v);

// --- Clients, shared by every screen -----------------------------------------------------------
let clients = [];
async function loadClients() {
  clients = (await call("GET", "/v1/clients")).clients.sort((a, b) => a.name.localeCompare(b.name));
  for (const sel of document.querySelectorAll("select[data-clients]")) {
    const keep = sel.value;
    sel.replaceChildren(...(sel.dataset.clients ? [el("option", { value: "", textContent: "All" })] : []), ...clients.map((c) => el("option", { value: c.name, textContent: c.name })), ...(sel.dataset.clients === "all" ? [el("option", { value: "none", textContent: "Unassigned" })] : []));
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  }
  renderClients();
}

// --- Earnings, at the top: today and this billing cycle per client (GET /v1/earnings) -----------
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const cycleLabel = ({ kind, from, to }) => (kind === "month" ? MONTH[Number(from.slice(5, 7)) - 1] : kind === "week" ? `Week of ${from.slice(5)}` : `${from.slice(5)} to ${to.slice(5)}`);
const amount = (n, cur, hidden) => (hidden ? "••••" : n == null ? null : money(n, cur));
async function loadEarnings() {
  try {
    const e = await call("GET", "/v1/earnings");
    $("earn").replaceChildren(...e.clients.map((c) => {
      const today = amount(c.today.amount, c.currency, e.hidden), unbilled = amount(c.cycle.unbilled.amount, c.currency, e.hidden), invoiced = amount(c.cycle.invoiced.amount, c.currency, e.hidden);
      const make = el("a", { href: "#make", textContent: "Make documents" });
      make.addEventListener("click", () => { $("m-client").value = c.client; $("m-from").value = c.cycle.from; $("m-to").value = c.cycle.to; excluded.clear(); });
      return el("div", { className: "c" },
        el("b", { textContent: c.client }),
        el("span", { textContent: `Today ${c.today.recorded.toFixed(2)} h recorded · ${c.today.billable.toFixed(2)} h billable${today ? ` · ${today}` : ""}` }),
        el("span", { textContent: `${cycleLabel(c.cycle)} ${c.cycle.billable.toFixed(2)} h billable · ${c.cycle.unbilled.hours.toFixed(2)} h unbilled${unbilled ? ` (${unbilled})` : ""}${c.cycle.invoiced.count ? ` · ${c.cycle.invoiced.count} invoiced${invoiced ? ` (${invoiced})` : ""}` : ""}` }),
        make);
    }));
    $("earn").hidden = !e.clients.length;
  } catch (x) { $("earn").hidden = true; }
}

// --- Tabs ---------------------------------------------------------------------------------------
const TABS = ["work", "make", "numbers", "settings"];
function showTab() {
  const name = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "work";
  for (const t of TABS) { $(`tab-${t}`).setAttribute("aria-selected", t === name); $(t).hidden = t !== name; }
  if (name === "work") loadWork();
  if (name === "make") loadMake();
  if (name === "numbers") loadNumbers();
  if (name === "settings") loadSettings();
}
for (const t of TABS) $(`tab-${t}`).addEventListener("click", () => { location.hash = t; });
addEventListener("hashchange", showTab);

// --- Work -----------------------------------------------------------------------------------------
$("w-from").value = monthStart; $("w-to").value = monthEnd; $("a-date").value = iso(today);
$("w-filter").addEventListener("change", loadWork);
$("w-filter").addEventListener("submit", (e) => e.preventDefault());

async function loadWork() {
  showErr($("w-err"));
  loadEarnings();
  const [from, to, client] = [$("w-from").value, $("w-to").value, $("w-client").value];
  if (!from || !to) return;
  try {
    const [{ entries }, chats] = await Promise.all([call("GET", `/v1/entries?from=${from}&to=${to}${client ? "&client=" + enc(client) : ""}`), listChats(call).catch(() => [])]);
    chatOf = new Map(chats.map((c) => [c.session, c]));
    const ask = entries.filter((e) => e.client === null), rest = entries.filter((e) => e.client !== null);
    const bySession = new Map();
    for (const e of ask) bySession.set(e.session, [...(bySession.get(e.session) || []), e]);
    const sessions = [...bySession.values()];
    $("w-ask-rows").replaceChildren(...sessions.map(askRow));
    $("w-ask").hidden = !sessions.length;
    $("w-rows").replaceChildren(...rest.map(workRow));
    $("w-none").hidden = entries.length > 0;
    workSummary(entries);
  } catch (e) { showErr($("w-err"), e); }
}

// The dates' totals: recorded time beside what will be billed, and the way to documents.
function workSummary(entries) {
  if (!entries.length) return $("w-sum").replaceChildren();
  const recorded = entries.reduce((a, e) => a + (e.recorded || 0), 0);
  const billed = entries.filter((e) => e.billable && e.client).reduce((a, e) => a + e.hours, 0);
  const ask = entries.filter((e) => e.client === null).length;
  $("w-sum").replaceChildren(...[
    el("span", {}, el("b", { textContent: String(entries.length) }), entries.length === 1 ? " entry" : " entries"),
    el("span", {}, el("b", { textContent: hm(recorded) }), " recorded"),
    el("span", {}, el("b", { textContent: billed.toFixed(2) }), " hours billable"),
    ask ? el("span", {}, el("b", { textContent: String(ask) }), " to assign") : null,
    el("a", { href: "#make", textContent: "Make documents" }),
  ].filter(Boolean));
}

// Who a session is for: a client, a new client named here, or not client work (recorded work).
// Manual work picks among clients only. pick(client) saves: a name, or false.
const NEW = "\u0000new", NONE = "\u0000none";
function clientPicker(e, label, pick) {
  const recorded = e.kind !== "manual";
  const sel = el("select", {},
    ...(e.client === null ? [el("option", { value: "", textContent: "Choose…" })] : []),
    ...clients.map((c) => el("option", { value: c.name, textContent: c.name })),
    el("option", { value: NEW, textContent: "New client…" }),
    ...(recorded ? [el("option", { value: NONE, textContent: "Not client work" })] : []));
  sel.value = e.client === false ? NONE : e.client ?? "";
  sel.setAttribute("aria-label", label);
  const name = el("input", { maxLength: 80, placeholder: "Client name", hidden: true });
  name.setAttribute("aria-label", `New client, ${e.date}`);
  const add = el("button", { type: "button", textContent: "Add", hidden: true });
  sel.addEventListener("change", () => {
    if (sel.value === NEW) { name.hidden = add.hidden = false; name.focus(); return; }
    name.hidden = add.hidden = true;
    if (sel.value) pick(sel.value === NONE ? false : sel.value);
  });
  const addClient = async () => {
    const n = name.value.trim();
    if (!n) return;
    showErr($("w-err"));
    try { await call("PUT", `/v1/clients/${enc(n)}`, {}); await loadClients(); pick(n); } catch (x) { showErr($("w-err"), x); }
  };
  add.addEventListener("click", addClient);
  name.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); addClient(); } });
  return el("div", { className: "fld" }, sel, name, add, e.clientHow === "auto" ? el("span", { className: "tag", textContent: "auto" }) : null);
}

// Choosing for a recorded entry chooses for its whole session, and can change what is learned
// for its place: the list is loaded again.
async function choose(e, client) { if (await patch(e, { client })) loadWork(); }

// Sessions with a chat backup: Delete chat, asked first, on each of their rows.
let chatOf = new Map();
function chatButton(e) {
  const chat = chatOf.get(e.session);
  if (!chat) return null;
  const b = el("button", { type: "button", className: "del", textContent: "Delete chat" });
  b.setAttribute("aria-label", `Delete chat, ${e.date}`);
  b.addEventListener("click", async () => {
    showErr($("w-err"));
    try { if (await deleteChat(call, chat)) loadWork(); } catch (x) { showErr($("w-err"), x); }
  });
  return b;
}

// Work rebuilt from the agent's transcript (workstub import), not recorded as it happened.
const importedTag = (e) => (e.imported ? el("span", { className: "tag", textContent: "imported" }) : null);

function askRow(list) {
  const e = list[0];
  return el("tr", {},
    el("td", { textContent: list.map((x) => x.date).join(", "), className: "first" }),
    el("td", { className: "desc full" }, e.description, importedTag(e)),
    el("td", { className: "n rec", textContent: hm(list.reduce((a, x) => a + x.recorded, 0)), dataset: { label: "Recorded" } }),
    el("td", { className: "full" }, clientPicker(e, `Who is this for, ${e.date}`, (client) => choose(e, client))),
    el("td", { className: "end" }, chatButton(e)),
  );
}

async function patch(entry, body) {
  showErr($("w-err"));
  try { const x = await call("PATCH", `/v1/entries/${enc(entry.key)}`, body); loadEarnings(); return x; }
  catch (e) { showErr($("w-err"), e); return null; }
}

function workRow(e) {
  const tr = el("tr");
  const manual = e.kind === "manual";
  const render = (x) => { Object.assign(e, x); tr.replaceWith(workRow(e)); };
  const field = (name, input, label) => {
    const edited = e.edited.includes(name);
    input.setAttribute("aria-label", label);
    input.addEventListener("change", async () => { const x = await patch(e, { [name]: input.type === "number" ? (input.value === "" ? null : Number(input.value)) : input.value }); if (x) render(x); });
    const reset = edited ? el("button", { type: "button", className: "reset", textContent: "↺" }) : null;
    reset?.setAttribute("aria-label", `Back to recorded ${name === "hours" ? "hours" : name}`);
    reset?.addEventListener("click", async () => { const x = await patch(e, { [name]: null }); if (x) render(x); });
    return el("div", { className: "fld" + (edited ? " edited" : "") }, input, reset);
  };
  const desc = field("description", el("input", { value: e.description, maxLength: 2000 }), `Description, ${e.date}`);
  const hours = field("hours", el("input", { type: "number", min: 0, max: 24, step: 0.25, value: e.hours }), `Billed hours, ${e.date}`);
  const billable = el("input", { type: "checkbox", checked: e.billable });
  billable.setAttribute("aria-label", `Billable, ${e.date}`);
  billable.addEventListener("change", async () => { const x = await patch(e, { billable: billable.checked }); if (x) render(x); else billable.checked = !billable.checked; });
  let del = null;
  if (manual) {
    del = el("button", { type: "button", className: "del", textContent: "Delete" });
    del.setAttribute("aria-label", `Delete work added by hand, ${e.date}`);
    del.addEventListener("click", async () => {
      try { await call("DELETE", `/v1/entries/${enc(e.key)}`); tr.remove(); loadEarnings(); } catch (x) { showErr($("w-err"), x); }
    });
  }
  tr.append(
    el("td", { textContent: e.date, className: "nw first" }),
    el("td", { className: "full" }, clientPicker(e, `Client, ${e.date}`, (client) => choose(e, client))),
    el("td", { className: "desc full" }, desc, manual ? el("span", { className: "tag", textContent: "added by hand" }) : null, importedTag(e),
      e.overlaps?.length ? el("span", { className: "tag", textContent: `at the same time as ${e.overlaps.join(", ")}` }) : null),
    el("td", { className: "n rec", textContent: hm(e.recorded), dataset: { label: "Recorded" } }),
    el("td", { className: "n hours", dataset: { label: "Billed" } }, hours),
    el("td", { dataset: { label: "Billable" } }, billable),
    el("td", { className: "end" }, del, manual ? null : chatButton(e)),
  );
  return tr;
}

$("w-add").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  showErr($("w-err"));
  try {
    await call("POST", "/v1/entries", { client: $("a-client").value, date: $("a-date").value, hours: Number($("a-hours").value), description: $("a-desc").value });
    $("a-hours").value = ""; $("a-desc").value = "";
    loadWork();
  } catch (e) { showErr($("w-err"), e); }
});

// --- Make -----------------------------------------------------------------------------------------
$("m-from").value = monthStart; $("m-to").value = monthEnd;
const excluded = new Set();
$("m-range").addEventListener("change", () => { excluded.clear(); loadMake(); });
$("m-range").addEventListener("submit", (e) => e.preventDefault());
const range = () => ({ client: $("m-client").value, from: $("m-from").value, to: $("m-to").value, exclude: [...excluded] });

async function loadMake() {
  showErr($("m-err")); $("m-status").textContent = ""; $("m-send").hidden = true;
  const r = range();
  if (!r.client || !r.from || !r.to) { $("m-rows").replaceChildren(); $("m-totals").replaceChildren(); return; }
  try {
    const { entries } = await call("GET", `/v1/entries?from=${r.from}&to=${r.to}&client=${enc(r.client)}`);
    $("m-rows").replaceChildren(...entries.map((e) => {
      const box = el("input", { type: "checkbox", checked: !excluded.has(e.key) });
      box.setAttribute("aria-label", `Include ${e.date}: ${e.description || "work"}`);
      box.addEventListener("change", () => { box.checked ? excluded.delete(e.key) : excluded.add(e.key); preview(); });
      return el("tr", {}, el("td", {}, box), el("td", { textContent: e.date, className: "nw" }), el("td", { textContent: e.description + (e.billable ? "" : " (not billable)") }), el("td", { className: "n", textContent: e.hours.toFixed(2) }));
    }));
    $("m-none").hidden = entries.length > 0;
    await preview();
  } catch (e) { showErr($("m-err"), e); }
  loadDocuments();
}

// What was made, newest first, with when it was emailed to you, and a way to resend it: made
// again with today's changes, the invoice keeping its number.
async function loadDocuments() {
  try {
    const { documents } = await call("GET", "/v1/documents");
    const day = (iso) => iso.slice(0, 10);
    $("d-rows").replaceChildren(...documents.map((d) => el("tr", {},
      el("td", { className: "nw", textContent: day(d.made), dataset: { label: "Made" } }), el("td", { className: "who full", textContent: d.client }), el("td", { className: "nw first", textContent: `${d.from} to ${d.to}` }),
      el("td", { className: "files full", textContent: d.files.filter((n) => !n.endsWith(".json")).join(", ") }), el("td", { className: "nw", textContent: d.sent ? `${day(d.sent.at)}${d.scheduled ? " (scheduled)" : ""}` : "", dataset: { label: "Emailed" } }),
      el("td", { className: "end" }, resendButton(d.client, d.from, d.to, (m) => { $("m-status").textContent = m; loadDocuments(); }, (e) => showErr($("m-err"), e))))));
  } catch (e) { showErr($("m-err"), e); }
}

// Resend documents: the client's timesheet, work report and invoice for these dates, made again
// with every change since, emailed to you (POST /v1/documents, send: "me").
function resendButton(client, from, to, done, fail) {
  const b = el("button", { type: "button", textContent: "Resend documents" });
  b.setAttribute("aria-label", `Resend documents, ${client}, ${from} to ${to}`);
  b.addEventListener("click", async () => {
    if (!confirm(`Make ${client}'s documents for ${from} to ${to} again, with your changes, and email them to ${accountEmail}?`)) return;
    b.disabled = true;
    try { const { document: d } = await call("POST", "/v1/documents", { client, from, to, send: "me" }); done(`Emailed to ${d.sent.to}`); loadEarnings(); } catch (e) { fail(e); }
    b.disabled = false;
  });
  return b;
}

async function preview() {
  showErr($("m-err"));
  try {
    const p = await call("POST", "/v1/documents", { ...range(), preview: true });
    const row = (k, v) => el("tr", {}, el("td", { textContent: k }), el("td", { className: "n", textContent: v }));
    $("m-totals").replaceChildren(
      row("Hours", p.hours),
      ...(p.subtotal == null ? [] : [row("Subtotal", money(p.subtotal, p.currency)), ...p.taxes.map((t) => row(`${t.name} ${t.rate}%`, money(t.amount, p.currency))), row(`Total (${p.currency})`, money(p.total, p.currency))]),
    );
  } catch (e) { $("m-totals").replaceChildren(); showErr($("m-err"), e); }
}

function download({ name, type, data }) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = el("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

$("m-make").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  showErr($("m-err")); $("m-status").textContent = "";
  const make = [...document.querySelectorAll("#m-make [name=doc]:checked")].map((b) => b.value);
  if (!make.length) return showErr($("m-err"), "Choose at least one document.");
  $("m-go").disabled = true;
  try {
    const made = { ...range(), make };
    const { files } = await call("POST", "/v1/documents", made);
    files.forEach(download);
    $("m-status").textContent = files.map((f) => f.name).join(", ");
    offerSend(made);
    loadDocuments();
    loadEarnings();
  } catch (e) { showErr($("m-err"), e); }
  $("m-go").disabled = false;
});

// After making: email the same documents to you, once confirmed. Never to the client: forwarding
// them is yours.
function offerSend(made) {
  const b = el("button", { type: "button", textContent: "Email to me" });
  b.addEventListener("click", async () => {
    if (!confirm(`Email the documents to ${accountEmail}?`)) return;
    showErr($("m-err")); $("m-status").textContent = "";
    try { const { document: d } = await call("POST", "/v1/documents", { ...made, send: "me" }); $("m-status").textContent = `Emailed to ${d.sent.to}`; loadDocuments(); } catch (e) { showErr($("m-err"), e); }
  });
  $("m-send").replaceChildren(b);
  $("m-send").hidden = false;
}

// --- Numbers (GET /v1/analytics) -------------------------------------------------------------------
// The last twelve months by default (the API takes at most 400 days).
$("n-from").value = iso(new Date(today.getFullYear(), today.getMonth() - 11, 1)); $("n-to").value = monthEnd;
$("n-filter").addEventListener("change", loadNumbers);
$("n-filter").addEventListener("submit", (e) => e.preventDefault());
let numbers = null;
async function loadNumbers() {
  showErr($("n-err"));
  const [from, to, client] = [$("n-from").value, $("n-to").value, $("n-client").value];
  if (!from || !to) return;
  if (to < from) return showErr($("n-err"), new Error("From must come before To."));
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 400) return showErr($("n-err"), new Error("Choose at most 400 days."));
  try { numbers = await call("GET", `/v1/analytics?from=${from}&to=${to}${client ? "&client=" + enc(client) : ""}`); drawNumbers(); } catch (e) { showErr($("n-err"), e); }
}
function drawNumbers() {
  if (!numbers || $("numbers").hidden) return;
  const width = $("numbers").clientWidth;
  cycleCards($("n-cycle"), numbers, width);
  overall($("n-overall"), $("n-clients"), numbers, width);
}
let lastWidth = 0;
new ResizeObserver(() => { const w = $("numbers").clientWidth; if (w && Math.abs(w - lastWidth) > 8) { lastWidth = w; drawNumbers(); } }).observe($("numbers"));

// --- Settings ---------------------------------------------------------------------------------------
// A list of small records edited as rows of inputs: tax registrations and taxes.
const SHAPES = {
  taxIds: [["name", "Name", "text"], ["number", "Number", "text"]],
  taxes: [["name", "Name", "text"], ["rate", "Rate %", "number"], ["number", "Number", "text"]],
};
function rows(box, shape, list = []) {
  box.replaceChildren();
  const add = (item = {}) => {
    const row = el("div", { className: "row" }, ...SHAPES[shape].map(([k, label, type]) => {
      const i = el("input", { type, name: k, placeholder: label, value: item[k] ?? "" });
      if (type === "number") Object.assign(i, { min: 0, max: 100, step: "any" });
      i.setAttribute("aria-label", label);
      return i;
    }));
    const rm = el("button", { type: "button", className: "del", textContent: "Remove" });
    rm.addEventListener("click", () => row.remove());
    row.append(rm);
    plus.before(row);
  };
  const plus = el("button", { type: "button", textContent: "Add" });
  plus.setAttribute("aria-label", shape === "taxes" ? "Add a tax" : "Add a tax registration");
  plus.style.justifySelf = "start";
  plus.addEventListener("click", () => add());
  box.append(plus);
  list.forEach(add);
}
const readRows = (box, shape) => [...box.querySelectorAll(".row")].map((r) => Object.fromEntries(SHAPES[shape].map(([k, , type]) => {
  const v = r.querySelector(`[name=${k}]`).value.trim();
  return [k, type === "number" ? Number(v) : v || undefined];
}))).filter((x) => x.name);

// Locales for documents: the language (English, French or Spanish) and how dates, numbers and
// money are written. "" is the default: yours for a client, en-CA for your settings.
const LOCALES = ["en-CA", "en-US", "en-GB", "fr-CA", "fr-FR", "es-ES", "es-MX"];
const localeName = (l) => new Intl.DisplayNames(["en"], { type: "language" }).of(l);
function localeOptions(sel, current, blank) {
  const list = current && !LOCALES.includes(current) ? [...LOCALES, current] : LOCALES;
  sel.replaceChildren(el("option", { value: "", textContent: blank }), ...list.map((l) => el("option", { value: l, textContent: localeName(l), selected: l === current })));
  return sel;
}

async function loadSettings() {
  const f = $("s-biz");
  try {
    const s = await call("GET", "/v1/settings");
    defaultCurrency = s.currency || "CAD";
    for (const k of ["name", "email", "phone", "address", "currency", "paymentTermsDays", "notes"]) f.elements[k].value = s[k] ?? "";
    defaultLocale = s.locale || "";
    f.elements.keepChats.checked = !!s.keepChats;
    f.elements.hideAmounts.checked = !!s.hideAmounts;
    localeOptions(f.elements.locale, s.locale, "Canadian English (default)");
    for (const box of f.querySelectorAll("[data-rows]")) rows(box, box.dataset.rows, s[box.dataset.rows]);
    chatBackups($("s-chats"), call);
    await loadClients();
  } catch (e) { showErr(f.querySelector(".err"), e); }
}

$("s-biz").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = ev.target, out = f.querySelector(".err"), status = f.querySelector(".status");
  showErr(out); status.textContent = "";
  const v = (k) => blankNull(f.elements[k].value.trim());
  const body = { name: v("name"), email: v("email"), phone: v("phone"), address: v("address"), currency: v("currency")?.toUpperCase() ?? null, paymentTermsDays: v("paymentTermsDays") == null ? null : Number(v("paymentTermsDays")), notes: v("notes"), locale: v("locale"), keepChats: f.elements.keepChats.checked, hideAmounts: f.elements.hideAmounts.checked };
  for (const box of f.querySelectorAll("[data-rows]")) body[box.dataset.rows] = readRows(box, box.dataset.rows);
  try { await call("PATCH", "/v1/settings", body); status.textContent = "Saved."; loadEarnings(); } catch (e) { showErr(out, e); }
});

const CYCLES = [["week", "Every week"], ["2weeks", "Every 2 weeks"], ["month", "Every month"], ["off", "Off: no email"]];
const open = new Set();
let defaultCurrency = "CAD", defaultLocale = "";

function renderClients() {
  $("s-clients").replaceChildren(...clients.map(clientForm));
}

function clientForm(c) {
  const id = (k) => `c-${clients.indexOf(c)}-${k}`;
  const input = (k, label, props = {}, wide = false) => el("div", wide ? { className: "wide" } : {}, el("label", { htmlFor: id(k), textContent: label }), el(props.rows ? "textarea" : "input", { id: id(k), name: k, value: c[k] ?? "", ...props }));
  const own = el("input", { type: "checkbox", name: "ownTaxes", checked: Array.isArray(c.taxes) });
  const taxBox = el("div", { className: "rows" });
  rows(taxBox, "taxes", c.taxes || []);
  taxBox.hidden = !own.checked;
  own.addEventListener("change", () => { taxBox.hidden = !own.checked; });
  const status = el("span", { className: "status", role: "status" });
  const err = el("p", { className: "err", role: "alert" });
  const del = el("button", { type: "button", textContent: "Delete client" });
  const form = el("form", {},
    el("div", { className: "grid" },
      input("rate", "Rate per hour", { type: "number", min: 0, step: "any" }),
      input("currency", "Currency", { maxLength: 3, pattern: "[A-Za-z]{3}", placeholder: defaultCurrency }),
      input("email", "Email (on the invoice)", { type: "email" }),
      input("contact", "Contact (Attn)", { maxLength: 120 }),
      input("paymentTermsDays", "Payment terms (days)", { type: "number", min: 0, max: 365, step: 1 }),
      el("div", {}, el("label", { htmlFor: id("locale"), textContent: "Language" }), localeOptions(el("select", { id: id("locale"), name: "locale" }), c.locale, defaultLocale ? `Yours (${localeName(defaultLocale)})` : "Yours")),
      input("taxId", "Tax ID"),
      input("address", "Address", { rows: 3, maxLength: 400 }, true),
      input("notes", "Invoice notes (instead of yours)", { rows: 2, maxLength: 1000 }, true),
    ),
    el("fieldset", {}, el("legend", { textContent: "Delivery" }),
      el("div", { className: "grid" },
        el("div", {}, el("label", { htmlFor: id("cycle"), textContent: "Billing cycle" }), el("select", { id: id("cycle"), name: "cycle" }, ...CYCLES.map(([v, t]) => el("option", { value: v, textContent: t, selected: (c.cycle || "month") === v })))),
        input("sendDaysBefore", "Send days early", { type: "number", min: 0, max: 14, step: 1, value: c.sendDaysBefore ?? 0 })),
      el("p", { className: "small muted", textContent: "At the end of each cycle, or that many days early, Workstub emails you the timesheet, work report and invoice. Forward them to your client." })),
    el("fieldset", {}, el("label", {}, own, " Different taxes for this client"), el("p", { className: "small muted", textContent: "Otherwise your default taxes apply." }), taxBox),
    el("div", { className: "actions" }, el("button", { className: "btn-primary", textContent: "Save" }), del, status),
    err,
  );
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault(); showErr(err); status.textContent = "";
    const f = form.elements, v = (k) => blankNull(f[k].value.trim());
    const body = {
      rate: v("rate") == null ? null : Number(v("rate")), currency: v("currency")?.toUpperCase() ?? null, email: v("email"), taxId: v("taxId"), address: v("address"),
      contact: v("contact"), notes: v("notes"), locale: v("locale"),
      paymentTermsDays: v("paymentTermsDays") == null ? null : Number(v("paymentTermsDays")),
      cycle: f.cycle.value, sendDaysBefore: v("sendDaysBefore") == null ? 0 : Number(v("sendDaysBefore")),
      taxes: own.checked ? readRows(taxBox, "taxes") : null,
    };
    try { Object.assign(c, await call("PUT", `/v1/clients/${enc(c.name)}`, body)); status.textContent = "Saved."; summary.textContent = c.name; } catch (e) { showErr(err, e); }
  });
  del.addEventListener("click", async () => {
    if (!confirm(`Delete ${c.name}? Their work stays in the record.`)) return;
    try { await call("DELETE", `/v1/clients/${enc(c.name)}`); open.delete(c.name); await loadClients(); } catch (e) { showErr(err, e); }
  });
  const summary = el("summary", { textContent: c.name });
  const d = el("details", { open: open.has(c.name) }, summary, form);
  d.addEventListener("toggle", () => { d.open ? open.add(c.name) : open.delete(c.name); });
  return d;
}

$("s-add").addEventListener("submit", async (ev) => {
  ev.preventDefault(); showErr($("c-err"));
  const name = $("c-new").value.trim();
  try { await call("PUT", `/v1/clients/${enc(name)}`, {}); $("c-new").value = ""; open.add(name); await loadClients(); } catch (e) { showErr($("c-err"), e); }
});

// --- Start --------------------------------------------------------------------------------------
function gate(text, link) {
  $("gate-link").textContent = link;
  $("gate").hidden = false;
}

async function start() {
  document.head.append(el("script", { src: "/analytics.js", defer: true }));
  const session = store(localStorage).get("ws-session");
  if (!session) return gate("", "Sign in");
  try {
    const p = await call("GET", "/api/plan", null, session);
    if (!p.token) return gate("", "Start Workstub Professional");
    token = p.token;
    accountEmail = p.email;
    document.documentElement.classList.add("pro");
  } catch { return gate("", "Sign in"); }
  $("ui").hidden = false;
  try { await loadClients(); } catch (e) { showErr($("w-err"), e); }
  loadEarnings();
  fromLink();
  showTab();
}

// The delivery email's link (/app?client=…&from=…&to=…#work): that client's dates in Work, and
// Resend documents for them once they look right.
function fromLink() {
  const q = new URLSearchParams(location.search), client = q.get("client"), from = q.get("from"), to = q.get("to");
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!client || !day.test(from || "") || !day.test(to || "") || !clients.some((c) => c.name === client)) return;
  $("w-client").value = client; $("w-from").value = from; $("w-to").value = to;
  const status = el("span", { className: "status", role: "status" });
  $("w-resend").replaceChildren(resendButton(client, from, to, (m) => { status.textContent = m; }, (e) => showErr($("w-err"), e)), status);
  $("w-resend").hidden = false;
}
start();
