// Work log (Professional): the dates' entries (GET /v1/entries), unassigned sessions first with
// who they are for, then every entry with its recorded and billed time and an Edit link to its
// own screen (#entry/<key>), where billed hours, description, billable and client change (PATCH
// /v1/entries/<key>). Recorded time and its source never change; work added by hand can be deleted.
import { $, el, call, enc, iso, today, monthStart, monthEnd, session, clients, loadClients, day, hrs, showErr, say, resendButton, time, watch, saved as kept } from "/ws/core.js";
import { number } from "/ws/format.js";
import { deleteChat, listChats } from "/chats.js";
import { setMake } from "/ws/docs.js";

// The filters stay for the tab (back, refresh, another screen and back).
const saved = (() => { try { return JSON.parse(session.get("ws-work")) || {}; } catch { return {}; } })();
$("w-from").value = saved.from || monthStart; $("w-to").value = saved.to || monthEnd; $("w-status").value = saved.status === "off" ? "not-billable" : saved.status || "";
$("a-date").value = iso(today);
const remember = () => session.set("ws-work", JSON.stringify({ from: $("w-from").value, to: $("w-to").value, client: $("w-client").value, status: $("w-status").value }));
$("w-filter").addEventListener("change", () => { remember(); loadWork(); });
$("w-filter").addEventListener("submit", (e) => e.preventDefault());

// Opens the log on a client's dates (from Overview's Review, and the delivery email's link).
export function setWork({ client, from, to }) {
  if (from) $("w-from").value = from;
  if (to) $("w-to").value = to;
  if (client !== undefined) $("w-client").value = client;
  $("w-status").value = "";
  saved.client = $("w-client").value;
  remember();
}
// #work/assign: at the sessions to assign, the first one's client list focused.
export async function show(at) {
  if (saved.client && !$("w-client").value && [...$("w-client").options].some((o) => o.value === saved.client)) $("w-client").value = saved.client;
  await loadWork();
  if (at === "assign" && !$("w-ask").hidden) { $("w-ask").scrollIntoView({ block: "start" }); $("w-ask-rows").querySelector("select")?.focus({ preventScroll: true }); }
}

let entries = new Map(), chatOf = new Map();
export async function loadWork() {
  showErr($("w-err"));
  const [from, to, client, status] = [$("w-from").value, $("w-to").value, $("w-client").value, $("w-status").value];
  if (!from || !to) return;
  try {
    const [{ entries: list }, chats] = await Promise.all([call("GET", `/v1/entries?from=${from}&to=${to}${client ? "&client=" + enc(client) : ""}`), listChats(call).catch(() => [])]);
    chatOf = new Map(chats.map((c) => [c.session, c]));
    entries = new Map(list.map((e) => [e.key, e]));
    const ask = list.filter((e) => e.client === null);
    // Newest first: today's work at the top.
    const all = list.filter((e) => e.client !== null && (!status || STATUS[status]?.(e)))
      .sort((x, y) => (y.date + (y.start || "")).localeCompare(x.date + (x.start || "")));
    // Entries of no time (0.00 h, left off documents) wait behind a toggle at the end.
    const none = all.filter(noTime), rest = showNoTime ? all : all.filter((e) => !noTime(e));
    const bySession = new Map();
    for (const e of ask) bySession.set(e.session, [...(bySession.get(e.session) || []), e]);
    $("w-ask-rows").replaceChildren(...[...bySession.values()].map(askRow));
    $("w-ask").hidden = !bySession.size;
    // Grouped by day: the first row of a day carries the day and its billed hours (shown on
    // phones, where the rows are cards; a desktop's table has the date in its own column).
    const dayTotal = new Map();
    for (const e of rest) dayTotal.set(e.date, (dayTotal.get(e.date) || 0) + (e.billable ? e.hours : 0));
    $("w-rows").replaceChildren(...rest.map((e, i) => workRow(e, i === 0 || rest[i - 1].date !== e.date ? dayTotal.get(e.date) : null)));
    $("w-list").hidden = !rest.length;
    $("w-notime").hidden = !none.length;
    $("w-notime").textContent = `${showNoTime ? "Hide" : "Show"} ${number(none.length)} with no time`;
    $("w-notime").setAttribute("aria-expanded", String(showNoTime));
    $("w-none").hidden = list.length > 0;
    summary(list, rest);
  } catch (e) { showErr($("w-err"), e); }
}

// The status filter: the API's (lib/api.mjs: GET /v1/entries status), from each entry's invoice.
const onDocuments = (e) => e.billable && e.hours > 0;
const STATUS = { billable: (e) => onDocuments(e) && !e.invoice, invoiced: (e) => !!e.invoice, "not-billable": (e) => !onDocuments(e) };

let showNoTime = false;
const noTime = (e) => Math.round((e.hours || 0) * 100) === 0;
$("w-notime").addEventListener("click", () => { showNoTime = !showNoTime; loadWork(); });

// The dates' totals: recorded time beside what will be billed.
function summary(all, shown) {
  if (!all.length) return say($("w-sum"));
  const recorded = shown.reduce((a, e) => a + (e.recorded || 0), 0);
  const billed = shown.filter((e) => e.billable && e.client).reduce((a, e) => a + e.hours, 0);
  const ask = all.filter((e) => e.client === null).length;
  $("w-sum").replaceChildren(el("b", { textContent: `${shown.length} ${shown.length === 1 ? "entry" : "entries"}` }), ` · ${hrs(recorded)} recorded · ${hrs(billed)} billable`, ask ? ` · ${ask} to assign` : "");
}

// Who a session is for: a client, a new client named here, or not client work (recorded work
// only). pick(value) gets a name or false.
const NEW = "\u0000new", NONE = "\u0000none";
export function clientPicker(e, label, pick, id) {
  const recorded = e.kind !== "manual";
  const sel = el("select", id ? { id } : {},
    ...(e.client === null ? [el("option", { value: "", textContent: "Choose…" })] : []),
    ...clients.map((c) => el("option", { value: c.name, textContent: c.name })),
    el("option", { value: NEW, textContent: "New client…" }),
    ...(recorded ? [el("option", { value: NONE, textContent: "Not client work" })] : []));
  sel.value = e.client === false ? NONE : e.client ?? "";
  if (!id) sel.setAttribute("aria-label", label);
  const name = el("input", { maxLength: 80, placeholder: "Client name", hidden: true });
  name.setAttribute("aria-label", `New client, ${e.date}`);
  const add = el("button", { type: "button", className: "btn-sm", textContent: "Add", hidden: true });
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
  return el("div", { className: "fld" }, sel, name, add);
}

async function patch(entry, body, errBox = $("w-err")) {
  showErr(errBox);
  try { return await call("PATCH", `/v1/entries/${enc(entry.key)}`, body); } catch (e) { showErr(errBox, e); return null; }
}

// Deletes a session's chat backup, asked first.
function chatButton(e, after) {
  const chat = chatOf.get(e.session);
  if (!chat) return null;
  const b = el("button", { type: "button", className: "del", textContent: "Delete chat" });
  b.setAttribute("aria-label", `Delete chat, ${e.date}`);
  b.addEventListener("click", async () => {
    showErr($("w-err"));
    try { if (await deleteChat(call, chat)) after(); } catch (x) { showErr($("w-err"), x); }
  });
  return b;
}

const tag = (text) => el("span", { className: "badge", textContent: text });
const imported = (e) => (e.imported ? tag("imported") : null);

function askRow(list) {
  const e = list[0];
  return el("tr", {},
    el("td", { className: "nw c-first c-date", textContent: list.map((x) => day(x.date)).join(", "), title: list.map((x) => x.date).join(", ") }),
    el("td", { className: "c-work c-wide" }, el("span", { className: "desc", textContent: e.description }), el("div", { className: "tags" }, imported(e))),
    el("td", { className: "n c-end", textContent: hrs(list.reduce((a, x) => a + x.recorded, 0)), dataset: { label: "Recorded" } }),
    el("td", { className: "c-wide" }, clientPicker(e, `Who is this for, ${e.date}`, async (client) => { if (await patch(e, { client })) loadWork(); })),
    el("td", { className: "c-act c-push" }, chatButton(e, loadWork)));
}

// Sessions that ran at the same time: how many, and a button to the ones in the list.
function overlapChip(e) {
  const n = e.overlaps?.length || 0;
  if (!n) return null;
  const b = el("button", { type: "button", className: "badge chip", textContent: `Overlaps ${number(n)} ${n === 1 ? "session" : "sessions"}` });
  b.addEventListener("click", () => {
    const rows = [...$("w-rows").querySelectorAll("tr")].filter((tr) => { const x = entries.get(tr.dataset.key); return x && x.date === e.date && e.overlaps.includes(x.short); });
    for (const tr of $("w-rows").querySelectorAll("tr.hl")) tr.classList.remove("hl");
    rows.forEach((tr) => tr.classList.add("hl"));
    rows[0]?.scrollIntoView({ block: "center" });
  });
  return b;
}

// Work on an invoice: its number, to its document. Read-only (the API refuses changes).
const invoiceChip = (e) => (e.invoice ? el("a", { className: "badge chip", href: `#documents/${enc(e.invoice.id)}`, textContent: e.invoice.markedBilled ? (e.invoice.number ? `Billed · ${e.invoice.number}` : "Billed") : `Invoiced · ${e.invoice.number}` }) : null);

// Where an entry's billed time came from, in a word.
// Recorded is the usual case: no word.
const source = (e) => (e.kind === "manual" ? "Added by hand" : e.imported ? "Imported" : e.edited.length ? "Edited" : null);

// dayHours: the day's billed hours on its first row, else null.
function workRow(e, dayHours) {
  const client = e.client === false ? "Not client work" : e.client;
  const edit = el("a", { className: "btn btn-sm view", href: `#entry/${enc(e.key)}`, textContent: "View" });
  edit.setAttribute("aria-label", `View ${e.date}: ${e.description || "work"}`);
  const tr = el("tr", { dataset: { key: e.key }, className: e.invoice ? "" : "go" },
    dayHours == null ? null : el("td", { className: "c-day", textContent: `${day(e.date)} · ${hrs(dayHours)}` }),
    el("td", { className: "nw c-first c-date", textContent: day(e.date), title: e.date }),
    el("td", { className: "c-work c-wide" }, el("b", { className: "desc", textContent: e.description || "(no description)" }), el("small", { textContent: client }),
      el("div", { className: "tags" },
        invoiceChip(e),
        overlapChip(e),
        // Past the client's max hours for the cycle (lib/book.mjs: capHours): recorded, not billed.
        e.over > 0 ? el("span", { className: "badge warn", textContent: `${hrs(e.over)} over the limit` }) : null,
        e.billable ? null : el("span", { className: "badge warn", textContent: "not billed" }))),
    el("td", { className: "n c-rec" + (hrs(e.recorded) === hrs(e.billable ? e.hours : 0) ? " same" : ""), textContent: e.kind === "manual" ? "" : hrs(e.recorded), dataset: { label: "Recorded" } }),
    el("td", { className: "n c-billed c-end", textContent: hrs(e.billable ? e.hours : 0) }),
    el("td", { className: "c-src" }, source(e) ? el("span", { className: "badge" + (e.edited.length || e.kind === "manual" ? " good" : ""), textContent: source(e) }) : null),
    el("td", { className: "c-act c-push" }, e.invoice ? null : edit));
  // The whole row opens the entry (View stays, for the keyboard); invoiced work is locked.
  if (!e.invoice) tr.addEventListener("click", (ev) => { if (!ev.target.closest("a, button, select, input") && !getSelection()?.toString()) location.hash = edit.getAttribute("href"); });
  return tr;
}

// --- Add work by hand ----------------------------------------------------------------------------
const addBox = (open) => { $("w-add-box").hidden = !open; if (open) { if ($("w-client").value && $("w-client").value !== "none") $("a-client").value = $("w-client").value; $("a-client").focus(); } };
$("w-add-open").addEventListener("click", () => addBox($("w-add-box").hidden));
$("w-add-cancel").addEventListener("click", () => addBox(false));
$("w-none-add").addEventListener("click", () => addBox(true));
$("w-add").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  showErr($("w-err"));
  try {
    await call("POST", "/v1/entries", { client: $("a-client").value, date: $("a-date").value, hours: Number($("a-hours").value), description: $("a-desc").value });
    $("a-hours").value = ""; $("a-desc").value = "";
    addBox(false);
    loadWork();
  } catch (e) { showErr($("w-err"), e); }
});
$("w-make").addEventListener("click", () => { const c = $("w-client").value; setMake({ client: c && c !== "none" ? c : undefined, from: $("w-from").value, to: $("w-to").value }); });

// --- One entry (#entry/<key>) ----------------------------------------------------------------------
let current = null, pickedClient;
export async function showEntry(key) {
  showErr($("e-err"));
  if (!entries.has(key)) await loadWork();
  const e = entries.get(key);
  $("e-missing").hidden = !!e;
  $("e-form").hidden = !e;
  if (!e) { $("e-sub").textContent = ""; return; }
  current = e; pickedClient = undefined;
  const manual = e.kind === "manual";
  $("e-sub").textContent = `${e.client === false ? "Not client work" : e.client ?? "Unassigned"} · ${day(e.date)}`;
  const fact = (k, v) => (v ? [el("dt", { textContent: k }), el("dd", { textContent: v })] : []);

  $("e-facts").replaceChildren(
    ...fact("Date", day(e.date)),
    ...fact("Recorded", manual ? "Added by hand" : hrs(e.recorded)),
    ...fact("Time", manual || !e.end ? null : `${time(e.start)} – ${time(e.end)}`),
    ...fact("Source", source(e)),
    ...fact("Overlaps", e.overlaps?.length ? `${number(e.overlaps.length)} ${e.overlaps.length === 1 ? "session" : "sessions"}` : null),
    ...fact("Shared", e.shared ? hrs(e.shared) : null));
  $("e-client-box").replaceChildren(clientPicker(e, "Client", (c) => { pickedClient = c; }, "e-client"));
  $("e-hours").value = e.hours;
  $("e-desc").value = e.description;
  $("e-billable").checked = !!e.billable;
  for (const [field, box, reset] of [["hours", "e-hours-box", "e-hours-reset"], ["description", "e-desc-box", "e-desc-reset"]]) {
    const edited = !manual && e.edited.includes(field);
    $(box).classList.toggle("edited", edited);
    $(reset).hidden = !edited;
  }
  $("e-delete").hidden = !manual;
  const chat = chatOf.get(e.session);
  $("e-chat").hidden = manual || !chat;
}

// Back to what was recorded: saved now, like the old inline ↺.
for (const [field, reset] of [["hours", "e-hours-reset"], ["description", "e-desc-reset"]]) $(reset).addEventListener("click", async () => {
  const x = await patch(current, { [field]: null }, $("e-err"));
  if (x) { Object.assign(current, x); entries.set(current.key, current); kept($("e-form")); showEntry(current.key); }
});

$("e-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const e = current, body = {};
  const hours = $("e-hours").value === "" ? null : Number($("e-hours").value), desc = $("e-desc").value;
  if (hours !== e.hours) body.hours = hours;
  if (desc !== e.description) body.description = desc;
  if ($("e-billable").checked !== !!e.billable) body.billable = $("e-billable").checked;
  if (pickedClient !== undefined && pickedClient !== e.client) body.client = pickedClient;
  if (Object.keys(body).length && !(await patch(e, body, $("e-err")))) return;
  kept($("e-form"));
  entries.delete(e.key);
  location.hash = "#work";
});

// Edited and not saved: leaving asks first (site/ws/core.js).
watch($("e-form"));
$("e-delete").addEventListener("click", async () => {
  if (!confirm(`Delete this work added by hand (${current.date})?`)) return;
  try { await call("DELETE", `/v1/entries/${enc(current.key)}`); kept($("e-form")); entries.delete(current.key); location.hash = "#work"; } catch (x) { showErr($("e-err"), x); }
});
$("e-chat").addEventListener("click", async () => {
  try { if (await deleteChat(call, chatOf.get(current.session))) { chatOf.delete(current.session); $("e-chat").hidden = true; } } catch (x) { showErr($("e-err"), x); }
});

// The delivery email's link (/app?client=…&from=…&to=…#work): that client's dates in the log,
// and Resend for them once they look right.
export function fromLink() {
  const q = new URLSearchParams(location.search), client = q.get("client"), from = q.get("from"), to = q.get("to");
  const isDay = /^\d{4}-\d{2}-\d{2}$/;
  if (!client || !isDay.test(from || "") || !isDay.test(to || "") || !clients.some((c) => c.name === client)) return;
  setWork({ client, from, to });
  const status = el("span", { className: "status", role: "status" });
  $("w-resend").replaceChildren(el("span", { className: "small", style: "flex:1 1 16em", textContent: `${client}, ${day(from)} to ${day(to)}` }),
    resendButton(client, from, to, (m) => { status.textContent = m; }, (e) => showErr($("w-err"), e)), status);
  $("w-resend-box").hidden = false;
}
