// Analytics (#overview/analytics[/time|clients]), reached from the Overview: GET /v1/analytics
// (lib/stats.mjs, the same numbers as the delivery email) for one date range
// and client, shown as one of three views:
//   Earnings  what the dates earned per currency, this cycle so far, per month, by client
//   Time      billable hours (recorded work and work added by hand apart), recorded time, per
//             month and weekday
//   Clients   every client's hours and earnings over the dates, and this billing cycle per client
//             (with where it ends at this pace once lib/stats.mjs gives it: five days worked)
// Only the shown view is drawn. Billable hours, the part added by hand and recorded time are never
// divided by one another. Money per currency, never added across currencies; •••• when hidden.
import { $, el, call, enc, iso, today, showErr, clients as allClients } from "/ws/core.js";
import { money, moneyShort, hours, day, span, monthShort, weekdays, number, time as clock, DASH, LOCALE } from "/ws/format.js";
import { columns, hbars, legend, table, donut, percents, clientColour } from "/ws/charts.js";
import { byHour, busiest } from "/ws/days.js";

const HIDDEN = "••••";
const CYCLE = { week: "This week", "2weeks": "These two weeks", month: "This month", off: "This month" };
// A chart is never wider than this: a year of months stays readable on a wide screen.
const CHART_MAX = 720;

// Date presets (the API takes 400 days); the last twelve months by default. Dates of your own
// are Custom; a preset sets both. Listened to before the form, so load() reads the new dates.
const y = today.getFullYear(), m = today.getMonth();
const PRESETS = {
  month: [new Date(y, m, 1), new Date(y, m + 1, 0)], last: [new Date(y, m - 1, 1), new Date(y, m, 0)], "3m": [new Date(y, m - 2, 1), new Date(y, m + 1, 0)],
  year: [new Date(y, 0, 1), new Date(y, 11, 31)], "12m": [new Date(y, m - 11, 1), new Date(y, m + 1, 0)],
};
const preset = (k) => { if (PRESETS[k]) [$("n-from").value, $("n-to").value] = PRESETS[k].map(iso); };
preset("12m");
$("n-preset").addEventListener("change", () => preset($("n-preset").value));
for (const id of ["n-from", "n-to"]) $(id).addEventListener("change", () => { $("n-preset").value = Object.keys(PRESETS).find((k) => PRESETS[k].map(iso).join() === `${$("n-from").value},${$("n-to").value}`) || "custom"; });
$("n-filter").addEventListener("change", load);
$("n-filter").addEventListener("submit", (e) => e.preventDefault());
$("n-retry").addEventListener("click", () => load());

let numbers = null, ticket = 0, view = "earnings", stale = true;
// Back from another screen: the numbers are fetched again. Between the views: drawn again only.
addEventListener("hashchange", (ev) => { if (!new URL(ev.oldURL).hash.startsWith("#overview/analytics")) stale = true; });
export function show(v = "earnings") {
  view = v;
  for (const a of document.querySelectorAll("[data-nview]")) a.dataset.nview === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  if (stale || !numbers) { stale = false; return load(); }
  draw();
}

async function load() {
  showErr($("n-err")); $("n-failed").hidden = true;
  const [from, to, client] = [$("n-from").value, $("n-to").value, $("n-client").value];
  if (!from || !to) return;
  if (to < from) return showErr($("n-err"), new Error("From must come before To."));
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 400) return showErr($("n-err"), new Error("Choose at most 400 days."));
  const mine = ++ticket;
  $("analysis").setAttribute("aria-busy", "true");
  if (!numbers) $("n-loading").hidden = false;
  try {
    const got = await call("GET", `/v1/analytics?from=${from}&to=${to}${client ? "&client=" + enc(client) : ""}`);
    if (mine !== ticket) return;
    numbers = got; draw();
  } catch (e) {
    if (mine !== ticket) return;
    $("n-body").hidden = true;
    $("n-failed").hidden = false; $("n-failed-msg").textContent = e.message || String(e);
  } finally {
    if (mine === ticket) { $("analysis").setAttribute("aria-busy", "false"); $("n-loading").hidden = true; }
  }
}

// A long figure (hundreds of millions) takes the whole row rather than breaking inside the number.
const stat = (label, value, note, lead = false) => el("div", { className: [String(value).length > 10 ? "long" : "", lead ? "lead" : ""].join(" ").trim() }, el("dt", { textContent: label }), el("dd", { className: "num", textContent: value }), note ? el("small", { textContent: note }) : null);
const figure = (name, ...kids) => el("figure", { className: "fig" }, el("figcaption", { textContent: name }), ...kids);
const empty = (text, ...acts) => el("div", { className: "empty" }, el("b", { textContent: text }), acts.length ? el("div", { className: "acts", style: "margin-top:10px" }, ...acts) : null);
const addClient = () => el("a", { className: "btn btn-primary", href: "#clients", textContent: "Add a client" });
const setRate = (client) => el("a", { className: "setrate", href: `#clients/${enc(client)}/rate`, textContent: "Set rate", ariaLabel: `Set ${client}'s rate` });
// The figures' width: their own box, at most CHART_MAX.
const chartWidth = (node) => Math.min(CHART_MAX, (node.clientWidth || 600) - 34);
const mLabel = (m, i) => monthShort(m.month, i === 0 || m.month.endsWith("-01"));

function draw() {
  if (!numbers || $("analysis").closest("[data-view]").hidden) return;
  const d = numbers;
  $("n-range").textContent = span(d.from, d.to);
  const body = $("n-body");
  body.hidden = false;
  body.dataset.nview = view;
  body.replaceChildren(...({ earnings, time, clients: byClient }[view] || earnings)(d));
  // Charts are drawn for the width the view's boxes got.
  requestAnimationFrame(() => body.querySelectorAll("[data-chart]").forEach((f) => f.draw()));
}
// A figure whose chart is drawn once it has a width.
function chartFig(name, paint) {
  const box = el("div", { className: "chartbox" });
  const f = figure(name, box);
  f.dataset.chart = "";
  f.draw = () => box.replaceChildren(...paint(chartWidth(f)));
  return f;
}

// --- Earnings: per currency; never added across currencies ---------------------------------------
function earnings(d) {
  if (!d.cycle.length && !d.clients.length) return [empty("No clients yet.", addClient())];
  if (d.hidden) return [el("dl", { className: "stats wide" }, stat("Earned", HIDDEN, "before taxes", true))];
  const cycleSoFar = (cur) => d.cycle.filter((c) => c.currency === cur && c.amount != null).reduce((a, c) => a + c.amount, 0);
  const curs = d.currencies.filter((c) => c.amount != null);
  // One currency: its figure leads. Several: each its own pair, earned and this cycle.
  const one = curs.length === 1;
  const stats = el("dl", { className: "stats wide" }, ...curs.flatMap((c) => [
    stat("Earned", money(c.amount, c.currency), one ? "before taxes" : null, one), stat("This cycle so far", money(cycleSoFar(c.currency), c.currency))]));
  // Per currency: each client's share when there are several, then per month and by client.
  // A client's colour comes from every client by name, so it never changes with the dates or rank.
  const order = (allClients.length ? allClients.map((c) => c.name) : d.clients.map((c) => c.client)).slice().sort((a, b) => a.localeCompare(b));
  const colour = (n) => clientColour(n, order);
  const figs = [];
  for (const { currency } of curs) {
    const amount = (m) => m.amounts?.[currency] ?? 0;
    if (!d.months.some((m) => amount(m) > 0)) continue;
    const list = d.clients.filter((c) => c.currency === currency && c.amount > 0).sort((a, b) => b.amount - a.amount);
    if (list.length > 1) figs.push(shareFig(list, currency, colour, span(d.from, d.to)));
    // With several clients, each month's bar is split by client: the pie's order and colours
    // (clients past the four colours are one grey part).
    const split = list.length > 1 && d.months.every((m) => m.byClient), parts = split ? splitParts(list, colour) : [];
    const partOf = (m, p) => p.clients.reduce((a, n) => a + (m.byClient[n] || 0), 0);
    figs.push(chartFig(`Earnings · ${currency}`, (w) => [
      columns(d.months.map((m, i) => {
        const month = monthShort(m.month, true), tip = `${month}: ${money(amount(m), currency)}`;
        if (!split) return { parts: [amount(m)], label: mLabel(m, i), tip };
        return { parts: parts.map((p) => partOf(m, p)), kinds: parts.map((p) => ({ cls: p.cls, client: p.client, tip: `${p.label}, ${month}: ${money(partOf(m, p), currency)}` })), label: mLabel(m, i), tip };
      }), { label: `Earnings per month in ${currency}, ${span(d.from, d.to)}${split ? ", by client" : ""}`, width: w, every: Math.ceil(d.months.length / Math.max(2, Math.floor(w / 70))), fmt: (n) => moneyShort(n, currency) }),
      split
        // A row per client a month earned from, then the month's total when there are several (three
        // columns, so it fits a phone).
        ? table(["Month", "Client", "Earned"], d.months.flatMap((m) => {
          const month = monthShort(m.month, true), rows = parts.filter((p) => partOf(m, p) > 0).map((p) => [month, p.label, money(partOf(m, p), currency)]);
          return rows.length > 1 ? [...rows, [month, "Total", money(amount(m), currency)]] : rows.length ? rows : [[month, "", money(0, currency)]];
        }))
        : table(["Month", "Earned"], d.months.map((m) => [monthShort(m.month, true), money(amount(m), currency)])),
      ...(list.length > 1 ? [el("p", { className: "fig-sub", textContent: "By client" }), hbars(list.map((c) => ({ label: c.client, value: c.amount, text: money(c.amount, currency), cls: colour(c.client), client: c.client })), { label: `Earnings by client in ${currency}, ${span(d.from, d.to)}`, width: w })] : [])]));
  }
  const unrated = d.clients.filter((c) => c.amount == null && c.hours > 0);
  return [stats,
    ...(figs.length ? [el("div", { className: "figs" }, ...figs)] : [el("p", { className: "muted", textContent: "No earnings in these dates." })]),
    ...(unrated.length ? [el("ul", { className: "todo" }, ...unrated.map((c) => el("li", {}, el("span", { textContent: `${c.client}: ${hours(c.hours)} without a rate` }), setRate(c.client))))] : [])];
}

// The parts of a currency's bars, as its pie has them: each client with a colour, largest first,
// then the rest as one grey part.
function splitParts(list, colour) {
  const named = list.filter((c) => colour(c.client) !== "k0"), rest = list.filter((c) => colour(c.client) === "k0");
  return [...named.map((c) => ({ label: c.client, clients: [c.client], cls: colour(c.client), client: c.client })),
    ...(rest.length ? [{ label: rest.length === 1 ? rest[0].client : `${rest.length} others`, clients: rest.map((c) => c.client), cls: "k0", client: rest.length === 1 ? rest[0].client : "" }] : [])];
}

// Each client's share of one currency's earnings: a ring, and beside it each client's name, amount
// and share (clients past the palette's four colours are one grey "Other" slice).
function shareFig(list, currency, colour, dates) {
  const amountOf = Object.fromEntries(list.map((c) => [c.client, c.amount]));
  const slices = splitParts(list, colour).map((p) => ({ ...p, value: p.clients.reduce((a, n) => a + amountOf[n], 0) }));
  const pct = percents(slices.map((s) => s.value));
  slices.forEach((s, i) => { s.tip = `${s.label}: ${money(s.value, currency)} · ${pct[i]}%`; });
  const f = figure(`By client · ${currency}`,
    el("div", { className: "share" },
      donut(slices, { label: `Share of earnings by client in ${currency}, ${dates}` }),
      el("ul", { className: "legend share-list" }, ...slices.map((s, i) => el("li", {}, el("span", { className: `key ${s.cls}` }), el("b", { textContent: s.label }), el("span", { textContent: `${money(s.value, currency)} · ${pct[i]}%` }))))),
    table(["Client", "Earned", "Share"], slices.map((s, i) => [s.label, money(s.value, currency), `${pct[i]}%`])));
  f.dataset.share = currency;
  return f;
}

// --- Time: billable hours lead; recorded time and work added by hand beside them ----------------
function time(d) {
  const stats = el("dl", { className: "stats wide" },
    stat("Billable", hours(d.hours), null, true), stat("Recorded", hours(d.recorded)), stat("Added by hand", hours(d.manual ?? 0)),
    stat("Days worked", number(d.daysWorked)), stat("Per day worked", d.daysWorked ? hours(d.avgPerDay) : DASH));
  const hand = d.months.some((m) => m.manual > 0);
  const wd = weekdays();
  // Per day and per hour need the entries themselves (their days and recorded stretches): fetched
  // after the figures above are shown.
  const more = el("div", { className: "figs" });
  const mine = ticket;
  entriesFor(d).then((list) => {
    if (mine !== ticket || view !== "time") return;
    more.replaceChildren(...[daysFig(d, list), hoursFig(list)].filter(Boolean));
    requestAnimationFrame(() => more.querySelectorAll("[data-chart]").forEach((f) => f.draw()));
  }, (e) => showErr($("n-err"), e));
  return [stats, more, el("div", { className: "figs" },
    chartFig("Billable hours per month", (w) => [
      ...(hand ? [legend([["bar", "Recorded work"], ["bar2", "Added by hand"]])] : []),
      columns(d.months.map((m, i) => ({ parts: [m.hours - (m.manual || 0), m.manual || 0], label: mLabel(m, i), tip: `${monthShort(m.month, true)}: ${hours(m.hours)}${m.manual ? ` (${hours(m.manual)} added by hand)` : ""}` })), { label: `Billable hours per month, ${span(d.from, d.to)}`, width: w, every: Math.ceil(d.months.length / Math.max(2, Math.floor(w / 70))) }),
      table(["Month", "Billable", "By hand", "Recorded"], d.months.map((m) => [monthShort(m.month, true), hours(m.hours), hours(m.manual || 0), hours(m.recorded)]))]),
    chartFig("Billable hours by weekday", (w) => [
      columns(d.byWeekday.map((v, i) => ({ parts: [v], label: wd[i], tip: `${wd[i]}: ${hours(v)}` })), { label: "Billable hours by day of the week", width: Math.min(w, 460) }),
      table(["Weekday", "Billable"], d.byWeekday.map((v, i) => [wd[i], hours(v)]))]))];
}

// The client work of the dates, as the Work log shows it (GET /v1/entries): fetched once per dates
// and client. Only client work counts, as in every other number here.
let fetched = null;
async function entriesFor(d) {
  const client = $("n-client").value, key = [d.from, d.to, client].join("|");
  if (fetched?.key !== key) {
    const { entries } = await call("GET", `/v1/entries?from=${d.from}&to=${d.to}${client ? "&client=" + enc(client) : ""}`);
    fetched = { key, list: entries.filter((e) => typeof e.client === "string") };
  }
  return fetched.list;
}
addEventListener("hashchange", (ev) => { if (!new URL(ev.oldURL).hash.startsWith("#overview/analytics")) fetched = null; });

// Billable hours per day, each day a link to its work in the Work log. Up to three months: past
// that a day is too thin to read or to pick.
const DAYS_MAX = 92;
function daysFig(d, list) {
  const dates = [];
  for (let t = new Date(`${d.from}T12:00`); iso(t) <= d.to && dates.length <= DAYS_MAX; t.setDate(t.getDate() + 1)) dates.push(iso(t));
  if (dates.length > DAYS_MAX) return null;
  const billed = new Map();
  for (const e of list) if (e.billable && e.hours > 0) billed.set(e.date, (billed.get(e.date) || 0) + e.hours);
  const at = (x) => Math.round((billed.get(x) || 0) * 100) / 100;
  return chartFig("Hours per day", (w) => [
    columns(dates.map((x, i) => ({ parts: [at(x)], label: i === 0 || x.endsWith("-01") || +x.slice(8) % 5 === 0 ? String(+x.slice(8)) : "", tip: `${day(x)}: ${hours(at(x))}`, href: `#work/${x}` })),
      { label: `Billable hours per day, ${span(d.from, d.to)}`, width: w }),
    table(["Day", "Billable"], dates.filter((x) => at(x) > 0).map((x) => [day(x), hours(at(x))]))]);
}

// Recorded hours in each hour of the day (overlapping sessions once), and the busiest stretch when
// most of the work falls in one (site/ws/days.js: busiest).
const hourName = (h) => clock(new Date(2000, 0, 1, h));
const hourShort = (h) => new Intl.DateTimeFormat(LOCALE, { hour: "numeric" }).format(new Date(2000, 0, 1, h));
function hoursFig(list) {
  const h = byHour(list), top = busiest(h);
  if (!h.some((x) => x > 0)) return null;
  return chartFig("Time of day", (w) => [
    ...(top ? [el("p", { className: "fig-sub" }, "Busiest ", el("b", { textContent: `${hourName(top.from)} – ${hourName(top.to % 24)}` }))] : []),
    columns(h.map((x, i) => ({ parts: [x], label: i % 6 === 0 ? hourShort(i) : "", tip: `${hourName(i)}: ${hours(x)}` })), { label: "Recorded hours by hour of the day", width: w }),
    table(["Hour", "Recorded"], h.map((x, i) => [hourName(i), hours(x)]))]);
}

// --- Clients: the dates per client, then this billing cycle per client ----------------------------
function byClient(d) {
  if (!d.clients.length) return [empty("No clients yet.", addClient())];
  const HEAD = ["Client", "Billable", "Added by hand", "Recorded", "Earned"];
  const earned = (c) => (d.hidden ? HIDDEN : c.amount == null ? setRate(c.client) : money(c.amount, c.currency));
  const rows = el("div", { className: "box" }, el("table", { className: "rows-t", id: "n-clients" },
    el("thead", {}, el("tr", {}, ...HEAD.map((t, i) => el("th", { className: i ? "n" : "", textContent: t })))),
    el("tbody", {}, ...d.clients.map((c) => el("tr", {},
      el("td", { className: "c-first c-who" }, el("b", { textContent: c.client })),
      el("td", { className: "n", textContent: hours(c.hours), dataset: { label: "Billable" } }),
      el("td", { className: "n", textContent: hours(c.manual ?? 0), dataset: { label: "By hand" } }),
      el("td", { className: "n", textContent: hours(c.recorded), dataset: { label: "Recorded" } }),
      el("td", { className: "n c-end" }, earned(c)))))));
  const cards = el("div", { className: "cards", id: "n-cycle" }, ...d.cycle.map((c) => {
    const amount = d.hidden ? HIDDEN : c.amount == null ? null : money(c.amount, c.currency);
    const end = c.projected != null && !d.hidden ? money(c.projected, c.currency) : c.projectedHours != null ? hours(c.projectedHours) : null;
    return el("article", { className: "card ccard" },
      el("header", {}, el("h3", { textContent: c.client }), el("span", { className: "muted small", textContent: `${CYCLE[c.kind] || "This cycle"} · ${span(c.from, c.to)}` })),
      el("dl", { className: "stats" },
        stat("Billable", hours(c.hours), c.manual > 0 ? `${hours(c.manual)} by hand` : null),
        stat("Recorded", hours(c.recorded)),
        amount ? stat("Earned so far", amount) : null,
        end ? stat("By the end", end, "at this pace") : null));
  }));
  return [rows, el("h2", { textContent: "This billing cycle" }), cards];
}

let lastWidth = 0;
new ResizeObserver(() => { const w = $("analysis").clientWidth; if (w && Math.abs(w - lastWidth) > 8) { lastWidth = w; $("n-body").querySelectorAll("[data-chart]").forEach((f) => f.draw()); } }).observe($("analysis"));
