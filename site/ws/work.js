// Work log (Professional): the work of some dates (GET /v1/entries), unassigned sessions first
// with who they are for, then either
//   Month (#work, #work/<YYYY-MM-DD>)  a calendar of the month, each day's billed hours, how many
//                                       entries and when they were recorded; the picked day's
//                                       work beside it (under it on a phone)
//   List (#work/list)                   every entry in a From and To, newest first
// Each entry opens its own screen (#entry/<key>), where billed hours, description, billable and
// client change (PATCH /v1/entries/<key>). Recorded time and its source never change; work added
// by hand can be deleted. Days and times are this browser's (site/ws/days.js).
import { $, el, call, enc, iso, today, monthStart, monthEnd, session, clients, loadClients, day, hrs, hrsOf, recMs, billMs, showErr, say, resendButton, time, watch, saved as kept } from "/ws/core.js";
import { number, hours, hoursShort, weekdays, LOCALE } from "/ws/format.js";
import { dayBounds, monthWeeks, stretches, daySummary } from "/ws/days.js";
import { deleteChat, listChats } from "/chats.js";
import { setMake } from "/ws/docs.js";

const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");
const section = document.querySelector("[data-view=work]");
// The filters, the view and the picked day stay for the tab (back, refresh, another screen and back).
const saved = (() => { try { return JSON.parse(session.get("ws-work")) || {}; } catch { return {}; } })();
$("w-from").value = saved.from || monthStart; $("w-to").value = saved.to || monthEnd; $("w-status").value = saved.status === "off" ? "not-billable" : saved.status || "";
$("a-date").value = iso(today);
let view = saved.view === "list" ? "list" : "month", picked = isDay(saved.day) ? saved.day : iso(today);
const remember = () => session.set("ws-work", JSON.stringify({ from: $("w-from").value, to: $("w-to").value, client: $("w-client").value, status: $("w-status").value, view, day: picked }));
$("w-filter").addEventListener("change", () => { remember(); loadWork(); });
$("w-filter").addEventListener("submit", (e) => e.preventDefault());

// Opens the log on a client (from a client's screen), or on a client's dates in the List (from
// Overview's Review, Create documents, and the delivery email's link); status: the List's filter.
export function setWork({ client, from, to, status = "" }) {
  if (from) $("w-from").value = from;
  if (to) $("w-to").value = to;
  if (from || to) view = "list";
  if (client !== undefined) $("w-client").value = client;
  $("w-status").value = status;
  saved.client = $("w-client").value;
  remember();
}

// The dates shown: the picked day's month, or the List's.
const range = () => (view === "list" ? [$("w-from").value, $("w-to").value] : [`${picked.slice(0, 7)}-01`, iso(new Date(+picked.slice(0, 4), +picked.slice(5, 7), 0))]);

// Between the days of a month already shown nothing is fetched again; from another screen (an
// entry changed, say) it is.
let stale = true, shownKey = "";
addEventListener("hashchange", (ev) => { if (!/^#work(\/|$)/.test(new URL(ev.oldURL).hash)) stale = true; });

// #work: the view last used; #work/list; #work/<day>: that day in its month; #work/assign: at the
// sessions to assign, the first one's client list focused.
export async function show(arg) {
  if (arg === "list") view = "list";
  else if (isDay(arg)) { view = "month"; picked = arg; }
  if (saved.client && !$("w-client").value && [...$("w-client").options].some((o) => o.value === saved.client)) $("w-client").value = saved.client;
  section.dataset.wview = view;
  for (const a of section.querySelectorAll("[data-wview]")) a.dataset.wview === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  section.querySelector("[data-wview=month]").href = `#work/${picked}`;
  remember();
  const key = [view, ...range(), $("w-client").value, $("w-status").value].join("|");
  if (!stale && key === shownKey) drawMonth();
  else await loadWork();
  if (arg === "assign" && !$("w-ask").hidden) { $("w-ask").scrollIntoView({ block: "start" }); $("w-ask-rows").querySelector("select")?.focus({ preventScroll: true }); }
}

let entries = new Map(), chatOf = new Map(), shown = [];
export async function loadWork() {
  showErr($("w-err"));
  const [from, to] = range(), [client, status] = [$("w-client").value, $("w-status").value];
  if (!from || !to) return;
  try {
    const [{ entries: list }, chats] = await Promise.all([call("GET", `/v1/entries?from=${from}&to=${to}${client ? "&client=" + enc(client) : ""}`), listChats(call).catch(() => [])]);
    chatOf = new Map(chats.map((c) => [c.session, c]));
    entries = new Map(list.map((e) => [e.key, e]));
    const ask = list.filter((e) => e.client === null);
    // Newest first: today's work at the top.
    const rest = list.filter((e) => e.client !== null && (!status || STATUS[status]?.(e)))
      .sort((x, y) => (y.date + (y.start || "")).localeCompare(x.date + (x.start || "")));
    shown = rest;
    stale = false; shownKey = [view, from, to, client, status].join("|");
    const bySession = new Map();
    for (const e of ask) bySession.set(e.session, [...(bySession.get(e.session) || []), e]);
    $("w-ask-rows").replaceChildren(...[...bySession.values()].map(askRow));
    $("w-ask").hidden = !bySession.size;
    if (view === "list") {
      // Grouped by day: the first row of a day carries the day and its billed hours (shown on
      // phones, where the rows are cards; a desktop's table has the date in its own column).
      const dayTotal = new Map();
      for (const e of rest) dayTotal.set(e.date, (dayTotal.get(e.date) || 0) + (e.billable ? e.hours : 0));
      $("w-rows").replaceChildren(...rest.map((e, i) => workRow(e, i === 0 || rest[i - 1].date !== e.date ? dayTotal.get(e.date) : null)));
      $("w-list").hidden = !rest.length;
      $("w-none").hidden = list.length > 0;
    } else drawMonth();
    summary(list, rest);
  } catch (e) { showErr($("w-err"), e); }
}

// --- Month ---------------------------------------------------------------------------------------
const longDay = new Intl.DateTimeFormat(LOCALE, { weekday: "long", month: "long", day: "numeric" });
const monthYear = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric" }), monthYearShort = new Intl.DateTimeFormat(LOCALE, { month: "short", year: "numeric" });
const dateOf = (d) => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const plusDays = (d, n) => { const x = dateOf(d); x.setDate(x.getDate() + n); return iso(x); };
const entriesWord = (n) => `${number(n)} ${n === 1 ? "entry" : "entries"}`;
// Stretches as parts of a day's bar: [{ left, width }] in %.
const bars = (date, spans) => { const [a, b] = dayBounds(date); return spans.map(([s, t]) => el("i", { style: `left:${((s - a) / (b - a)) * 100}%;width:${((t - s) / (b - a)) * 100}%` })); };
$("w-cal-head").replaceChildren(...weekdays().map((w) => el("span", { textContent: w })));

let focusDay = false, reveal = false;
function drawMonth() {
  const month = picked.slice(0, 7), now = iso(new Date()), byDay = new Map();
  for (const e of shown) byDay.set(e.date, [...(byDay.get(e.date) || []), e]);
  // The month's short name on the narrowest phones.
  $("w-month").replaceChildren(el("span", { className: "long", textContent: monthYear.format(dateOf(picked)) }), el("span", { className: "short", textContent: monthYearShort.format(dateOf(picked)) }));
  $("w-cal").replaceChildren(...monthWeeks(month).flat().map((d, i) => {
    const n = el("b", { textContent: String(+d.slice(8)) });
    if (!d.startsWith(month)) return el("span", { ariaHidden: "true" }, n);
    const list = byDay.get(d) || [], s = daySummary(d, list);
    const b = el("button", { type: "button", className: [i % 7 > 4 ? "we" : "", list.length ? "has" : ""].join(" ").trim(), dataset: { date: d } }, n,
      list.length ? [el("span", { className: "h" }, hoursShort(s.billed), el("span", { className: "u", textContent: " h" })), el("span", { className: "c", textContent: entriesWord(list.length) })] : null,
      el("span", { className: "strip" }, bars(d, s.spans)));
    b.setAttribute("aria-label", `${longDay.format(dateOf(d))}${list.length ? `: ${hours(s.billed)}, ${entriesWord(list.length)}` : ""}`);
    b.setAttribute("aria-pressed", String(d === picked));
    if (d === now) b.setAttribute("aria-current", "date");
    return b;
  }));
  drawDay(byDay.get(picked) || []);
  if (focusDay) $("w-cal").querySelector("[aria-pressed=true]")?.focus();
  if (reveal && matchMedia("(max-width:1060px)").matches) $("w-day").scrollIntoView({ block: "start" });
  focusDay = reveal = false;
}

// The agent a session was recorded in.
const AGENT = { "claude-code": "Claude Code", codex: "Codex" };
// When an entry was worked, in a few words: its recorded stretches, else first to last event.
function when(e) {
  if (e.kind === "manual") return "";
  const s = stretches(e);
  return s.length ? `${time(s[0][0])} – ${time(s.at(-1)[1])}` : e.start && e.end ? `${time(e.start)} – ${time(e.end)}` : "";
}
const startOf = (e) => stretches(e)[0]?.[0] ?? (e.kind === "manual" ? Infinity : Date.parse(e.start) || Infinity);

function drawDay(list) {
  list = [...list].sort((x, y) => startOf(x) - startOf(y));
  const s = daySummary(picked, list), recorded = list.some((e) => e.kind !== "manual");
  $("w-day-title").textContent = longDay.format(dateOf(picked));
  const fact = (k, v) => [el("div", {}, el("dt", { textContent: k }), el("dd", { className: "num", textContent: v }))];
  // Billed is recorded time (each client's day to the quarter hour) plus work added by hand: both shown.
  const hand = list.filter((e) => e.kind === "manual" && e.billable).reduce((a, e) => a + e.hours, 0);
  $("w-day-stats").replaceChildren(...fact("Billed", hours(s.billed)), ...(recorded ? fact("Recorded", hours(s.recorded)) : []), ...(hand ? fact("Added by hand", hours(hand)) : []), ...(s.first ? fact("Time", `${time(s.first)} – ${time(s.last)}`) : []));
  $("w-day-strip").replaceChildren(...bars(picked, s.spans));
  $("w-day-rows").replaceChildren(...list.map((e) => workRow(e, null, [when(e), AGENT[e.agent]].filter(Boolean).join(" · "))));
  $("w-day-list").hidden = $("w-day").querySelector(".sec").hidden = !list.length;
  $("w-day-none").hidden = !!list.length;
}

const go = (d) => { if (d !== picked || view !== "month") location.hash = `#work/${d}`; };
$("w-cal").addEventListener("click", (ev) => { const b = ev.target.closest("button[data-date]"); if (b) { reveal = true; go(b.dataset.date); } });
// Arrows move between days (across months too), the day picked as it is reached.
const STEP = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
$("w-cal").addEventListener("keydown", (ev) => {
  const b = ev.target.closest("button[data-date]");
  if (!b || !(ev.key in STEP)) return;
  ev.preventDefault();
  focusDay = true;
  go(plusDays(b.dataset.date, STEP[ev.key]));
});
const monthStep = (n) => { const x = dateOf(picked), last = new Date(x.getFullYear(), x.getMonth() + n + 1, 0).getDate(); go(iso(new Date(x.getFullYear(), x.getMonth() + n, Math.min(x.getDate(), last)))); };
$("w-prev").addEventListener("click", () => monthStep(-1));
$("w-next").addEventListener("click", () => monthStep(1));
$("w-today").addEventListener("click", () => go(iso(new Date())));

// The status filter: the API's (lib/api.mjs: GET /v1/entries status), from each entry's invoice.
const onDocuments = (e) => e.billable && e.hours > 0;
const STATUS = { billable: (e) => onDocuments(e) && !e.invoice, invoiced: (e) => !!e.invoice, "not-billable": (e) => !onDocuments(e) };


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
    const body = b.closest("tbody");
    const rows = [...body.querySelectorAll("tr")].filter((tr) => { const x = entries.get(tr.dataset.key); return x && x.date === e.date && e.overlaps.includes(x.short); });
    for (const tr of body.querySelectorAll("tr.hl")) tr.classList.remove("hl");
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

// dayHours: the day's billed hours on its first row, else null. at: the time, in a day's rows
// (in place of the date).
function workRow(e, dayHours, at) {
  const client = e.client === false ? "Not client work" : e.client;
  const edit = el("a", { className: "btn btn-sm view", href: `#entry/${enc(e.key)}`, textContent: "View" });
  edit.setAttribute("aria-label", `View ${e.date}: ${e.description || "work"}`);
  const tr = el("tr", { dataset: { key: e.key }, className: e.invoice ? "" : "go" },
    dayHours == null ? null : el("td", { className: "c-day", textContent: `${day(e.date)} · ${hrs(dayHours)}` }),
    el("td", { className: "nw c-first c-date", textContent: at ?? day(e.date), title: e.date }),
    el("td", { className: "c-work c-wide" }, el("b", { className: "desc", textContent: e.description || "(no description)" }), el("small", { textContent: client }),
      el("div", { className: "tags" },
        invoiceChip(e),
        overlapChip(e),
        // Past the client's max hours for the cycle (lib/book.mjs: capHours): recorded, not billed.
        e.over > 0 ? el("span", { className: "badge warn", textContent: `${hrs(e.over)} over the limit` }) : null,
        e.billable ? null : el("span", { className: "badge warn", textContent: "not billed" }))),
    el("td", { className: "n c-rec" + (hrsOf(e.recorded, recMs(e)) === hrsOf(e.billable ? e.hours : 0, billMs(e)) ? " same" : ""), textContent: e.kind === "manual" ? "" : hrsOf(e.recorded, recMs(e)), dataset: { label: "Recorded" } }),
    el("td", { className: "n c-billed c-end", textContent: hrsOf(e.billable ? e.hours : 0, billMs(e)) }),
    el("td", { className: "c-src" }, source(e) ? el("span", { className: "badge" + (e.edited.length || e.kind === "manual" ? " good" : ""), textContent: source(e) }) : null),
    el("td", { className: "c-act c-push" }, e.invoice ? null : edit));
  // The whole row opens the entry (View stays, for the keyboard); invoiced work is locked.
  if (!e.invoice) tr.addEventListener("click", (ev) => { if (!ev.target.closest("a, button, select, input") && !getSelection()?.toString()) location.hash = edit.getAttribute("href"); });
  return tr;
}

// --- Add work by hand ----------------------------------------------------------------------------
const addBox = (open) => { $("w-add-box").hidden = !open; if (open) { if (view === "month") $("a-date").value = picked; if ($("w-client").value && $("w-client").value !== "none") $("a-client").value = $("w-client").value; $("a-client").focus(); } };
$("w-add-open").addEventListener("click", () => addBox($("w-add-box").hidden));
$("w-add-cancel").addEventListener("click", () => addBox(false));
$("w-none-add").addEventListener("click", () => addBox(true));
$("w-day-add").addEventListener("click", () => addBox(true));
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
$("w-make").addEventListener("click", () => { const c = $("w-client").value; const [from, to] = range(); setMake({ client: c && c !== "none" ? c : undefined, from, to }); });

// --- One entry (#entry/<key>) ----------------------------------------------------------------------
// An entry listed elsewhere (the Overview's recent work): its screen opens without the log's dates.
export const knowEntry = (e) => entries.set(e.key, e);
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
    ...fact("Recorded", manual ? "Added by hand" : hrsOf(e.recorded, recMs(e))),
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
