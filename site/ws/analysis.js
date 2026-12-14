// Analytics (#overview/analytics), reached from the Overview: GET /v1/analytics (lib/stats.mjs, the
// same numbers as the work report and the delivery email) for chosen dates and client. This
// billing cycle per client (with a projection only once lib/stats.mjs gives one: five days worked),
// then the dates' work by month, weekday and client. Billable hours, the part added by hand and
// recorded time stay apart and are never divided by one another. Money per currency, never added
// across currencies; •••• when amounts are hidden.
import { $, el, call, enc, iso, today, monthEnd, showErr } from "/ws/core.js";
import { money, moneyShort, hours, duration, day, span, monthShort, weekdays, number } from "/ws/format.js";
import { columns, hbars, legend, table } from "/ws/charts.js";

const HIDDEN = "••••";
const CYCLE = { week: "This week", "2weeks": "These two weeks", month: "This month", off: "This month" };

// The last twelve months by default (the API takes 400 days).
$("n-from").value = iso(new Date(today.getFullYear(), today.getMonth() - 11, 1)); $("n-to").value = monthEnd;
$("n-filter").addEventListener("change", load);
$("n-filter").addEventListener("submit", (e) => e.preventDefault());
$("n-retry").addEventListener("click", () => load());

let numbers = null, ticket = 0;
export const show = () => load();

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
    $("n-failed").hidden = false; $("n-failed-msg").textContent = e.message || String(e);
  } finally {
    if (mine === ticket) { $("analysis").setAttribute("aria-busy", "false"); $("n-loading").hidden = true; }
  }
}

// A long figure (hundreds of millions) takes the whole row rather than breaking inside the number.
const stat = (label, value, note) => el("div", { className: String(value).length > 11 ? "long" : "" }, el("dt", { textContent: label }), el("dd", { className: "num", textContent: value }), note ? el("small", { textContent: note }) : null);
const figure = (name, ...kids) => el("figure", { className: "fig" }, el("figcaption", { textContent: name }), ...kids);
const box = (id) => $(id);
const widthOf = (node) => node.clientWidth || 600;

function draw() {
  if (!numbers || $("analysis").closest("[data-view]").hidden) return;
  const d = numbers;
  $("n-body").hidden = false;
  cycles(d); overall(d); byClient(d);
}

// This billing cycle, per client: hours (and the part added by hand), recorded time, earnings so
// far, where it ends at this pace (once there is enough to go on), hours per day.
function cycles(d) {
  const host = box("n-cycle");
  if (!d.cycle.length) { host.replaceChildren(el("p", { className: "muted", textContent: "No clients yet." })); return; }
  host.replaceChildren(...d.cycle.map((c) => {
    const card = el("article", { className: "card ccard" });
    const earned = d.hidden ? HIDDEN : c.amount == null ? null : money(c.amount, c.currency);
    const end = c.projected != null && !d.hidden ? money(c.projected, c.currency) : c.projectedHours != null ? hours(c.projectedHours) : null;
    card.append(
      el("header", {}, el("h3", { textContent: c.client }), el("span", { className: "muted small", textContent: `${CYCLE[c.kind] || "This cycle"} · ${span(c.from, c.to)}${c.currency && earned ? ` · ${c.currency}` : ""}` })),
      el("dl", { className: "stats" },
        stat("Billable", hours(c.hours), c.manual > 0 ? `${hours(c.manual)} added by hand` : null),
        stat("Recorded", duration(c.recorded)),
        earned ? stat("Earned so far", earned, "before taxes") : null,
        end ? stat("By the end", end, "at this pace") : stat("By the end", "—", "from 5 days worked"),
        stat("Per day worked", c.daysWorked ? hours(c.avgPerDay) : "—", `${number(c.daysWorked)} ${c.daysWorked === 1 ? "day" : "days"} worked`)));
    const chart = el("div", { className: "chartbox" });
    card.append(chart);
    requestAnimationFrame(() => {
      const w = widthOf(chart);
      chart.replaceChildren(
        columns(c.byDay.map((x) => ({ parts: [x.hours], label: day(x.date), tip: `${day(x.date)}: ${hours(x.hours)}` })), { label: `${c.client}, billable hours per day this cycle: ${hours(c.hours)} over ${c.daysWorked} days worked`, width: w, height: 120, every: Math.ceil(c.byDay.length / Math.max(2, Math.floor(w / 70))) }),
        table(["Day", "Hours"], c.byDay.map((x) => [day(x.date), hours(x.hours)])));
    });
    return card;
  }));
}

// The dates: totals, per month, per weekday.
function overall(d) {
  const host = box("n-overall");
  $("n-range").textContent = span(d.from, d.to);
  host.replaceChildren(el("dl", { className: "stats wide" },
    stat("Billable", hours(d.hours)), stat("Added by hand", hours(d.manual ?? 0)), stat("Recorded", duration(d.recorded)),
    stat("Days worked", number(d.daysWorked), d.daysWorked ? `${hours(d.avgPerDay)} per day` : null),
    ...(d.hidden ? [stat("Earned", HIDDEN)] : d.currencies.filter((c) => c.amount != null).map((c) => stat(`Earned, ${c.currency}`, money(c.amount, c.currency), "before taxes")))));
  const charts = el("div", { className: "figs" });
  host.append(charts);
  requestAnimationFrame(() => {
    const w = widthOf(charts) - 34;
    const every = Math.ceil(d.months.length / Math.max(2, Math.floor(w / 56)));
    const mLabel = (m, i) => monthShort(m.month, i === 0 || m.month.endsWith("-01"));
    const hand = d.months.some((m) => m.manual > 0);
    const figs = [figure("Billable hours per month",
      ...(hand ? [legend([["bar", "Recorded work"], ["bar2", "Added by hand"]])] : []),
      columns(d.months.map((m, i) => ({ parts: [m.hours - (m.manual || 0), m.manual || 0], label: mLabel(m, i), tip: `${monthShort(m.month, true)}: ${hours(m.hours)}${m.manual ? ` (${hours(m.manual)} added by hand)` : ""}` })), { label: `Billable hours per month, ${span(d.from, d.to)}`, width: w, every }),
      table(["Month", "Billable", "By hand", "Recorded"], d.months.map((m) => [monthShort(m.month, true), hours(m.hours), hours(m.manual || 0), duration(m.recorded)])))];
    if (!d.hidden) for (const { currency } of d.currencies) {
      const amount = (m) => m.amounts?.[currency] ?? 0;
      if (!d.months.some((m) => amount(m) > 0)) continue;
      figs.push(figure(`Earnings per month, ${currency}`,
        columns(d.months.map((m, i) => ({ parts: [amount(m)], label: mLabel(m, i), tip: `${monthShort(m.month, true)}: ${money(amount(m), currency)}` })), { label: `Earnings per month in ${currency}, ${span(d.from, d.to)}`, width: w, every, fmt: (n) => moneyShort(n, currency) }),
        table(["Month", currency], d.months.map((m) => [monthShort(m.month, true), money(amount(m), currency)]))));
    }
    const wd = weekdays();
    figs.push(figure("Billable hours by weekday",
      columns(d.byWeekday.map((v, i) => ({ parts: [v], label: wd[i], tip: `${wd[i]}: ${hours(v)}` })), { label: "Billable hours by day of the week", width: Math.min(w, 460) }),
      table(["Weekday", "Hours"], d.byWeekday.map((v, i) => [wd[i], hours(v)]))));
    charts.replaceChildren(...figs);
  });
}

// Per client: earnings per currency (bars), then every client's hours and earnings.
function byClient(d) {
  const host = box("n-clients");
  const HEAD = ["Client", "Billable", "Added by hand", "Recorded", "Earned"];
  const rows = d.clients.map((c) => [c.client, hours(c.hours), hours(c.manual ?? 0), duration(c.recorded), d.hidden ? HIDDEN : c.amount == null ? "No rate" : money(c.amount, c.currency) + (d.currencies.length > 1 ? ` ${c.currency}` : "")]);
  const figs = el("div", { className: "figs" });
  host.replaceChildren(figs,
    el("div", { className: "box" }, el("table", { className: "rows-t" }, el("thead", {}, el("tr", {}, ...HEAD.map((t, i) => el("th", { className: i ? "n" : "", textContent: t })))),
      el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((t, i) => (i ? el("td", { className: i === 4 ? "n c-end" : "n", textContent: t, dataset: i === 4 ? {} : { label: HEAD[i] } }) : el("td", { className: "c-first c-wide" }, el("b", { textContent: t }))))))))));
  if (d.hidden) return;
  requestAnimationFrame(() => {
    const w = Math.min(widthOf(figs) - 34, 560);
    figs.replaceChildren(...d.currencies.map(({ currency }) => {
      const list = d.clients.filter((c) => c.currency === currency && c.amount > 0).sort((a, b) => b.amount - a.amount);
      return list.length ? figure(`Earnings by client, ${currency}`, hbars(list.map((c) => ({ label: c.client, value: c.amount, text: money(c.amount, currency) })), { label: `Earnings by client in ${currency}, ${span(d.from, d.to)}`, width: w })) : null;
    }).filter(Boolean));
  });
}

let lastWidth = 0;
new ResizeObserver(() => { const w = $("analysis").clientWidth; if (w && Math.abs(w - lastWidth) > 8) { lastWidth = w; draw(); } }).observe($("analysis"));
