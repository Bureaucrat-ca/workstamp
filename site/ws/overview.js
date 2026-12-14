// Overview (Professional), the first screen: how much is unbilled, what is ready to bill, what to
// do next. In order: the billing period (this cycle or the last one), unbilled earnings per
// currency (never added across currencies), billable hours and the cycles, the clients ready to
// bill with Review work and Create invoice, billable hours per day, the latest documents, and a
// link to Analytics (#overview/analytics, site/ws/analysis.js).
// Data: GET /v1/earnings?period= (lib/earnings.mjs) and GET /v1/documents. Amounts are before
// taxes; •••• when hidden. Work added by hand is billable but never shown as recorded.
import { $, el, call, session, showErr } from "/ws/core.js";
import { money, moneyCode, hours, duration, day, span, cycleLine, number } from "/ws/format.js";
import { columns, legend, table } from "/ws/charts.js";
import { setWork } from "/ws/work.js";
import { setMake } from "/ws/docs.js";

const HIDDEN = "••••";
let period = session.get("ws-period") === "previous" ? "previous" : "current";
let data = null, shownFor = null, loading = 0;

for (const b of document.querySelectorAll("[data-period]")) b.addEventListener("click", () => {
  if (b.dataset.period === period) return;
  period = b.dataset.period;
  session.set("ws-period", period === "previous" ? "previous" : null);
  show();
});
$("o-retry").addEventListener("click", () => show());

function state(name, error) {
  $("o-loading").hidden = name !== "loading";
  $("o-failed").hidden = name !== "failed";
  $("o-start").hidden = name !== "start";
  $("o-body").hidden = name !== "ready";
  $("overview-main").setAttribute("aria-busy", String(name === "loading"));
  showErr($("o-err"), error);
}

export async function show() {
  for (const b of document.querySelectorAll("[data-period]")) b.setAttribute("aria-pressed", String(b.dataset.period === period));
  $("o-sub").textContent = period === "previous" ? "Last billing cycles" : "Current billing cycles";
  const ticket = ++loading;
  if (shownFor !== period) state("loading");
  let e, documents;
  try { [e, { documents }] = await Promise.all([call("GET", `/v1/earnings${period === "previous" ? "?period=previous" : ""}`), call("GET", "/v1/documents")]); }
  catch (x) { if (ticket === loading) { shownFor = null; state("failed", x); } return; }
  if (ticket !== loading) return;
  shownFor = period;
  if (!e.clients.length) return state("start");
  data = { e, documents };
  state("ready");
  draw();
}

// --- Unbilled: the one large figure, a line per currency (the largest first) -----------------------
function unbilled(e) {
  const box = $("o-amounts");
  // Alphabetical: amounts in different currencies can't be ranked against each other.
  const totals = e.totals.filter((t) => t.cycle.unbilled > 0 || e.hidden);
  const noRate = e.clients.filter((c) => c.cycle.unbilled.amount == null && c.cycle.unbilled.hours > 0 && !e.hidden);
  const noRateHours = noRate.reduce((a, c) => a + c.cycle.unbilled.hours, 0);
  const ready = e.clients.filter((c) => c.status === "ready").length;
  if (e.hidden) box.replaceChildren(el("p", { className: "hero-amt" }, el("span", { className: "big num", textContent: HIDDEN })));
  else if (totals.length) box.replaceChildren(...totals.map((t) => el("p", { className: totals.length > 1 ? "hero-amt more" : "hero-amt" }, el("span", { className: "big num", textContent: money(t.cycle.unbilled, t.currency) }), el("span", { className: "code", textContent: t.currency }))));
  else if (noRateHours > 0) box.replaceChildren(el("p", { className: "hero-amt" }, el("span", { className: "big num", textContent: hours(noRateHours) })));
  else box.replaceChildren(el("p", { className: "hero-amt" }, el("span", { className: "big num zero", textContent: money(0, e.totals[0]?.currency || "CAD") })));
  const notes = [];
  if (ready) notes.push(`${ready} ${ready === 1 ? "client" : "clients"} ready to bill`);
  else notes.push(e.clients.some((c) => c.status === "invoiced") ? "Everything billable is invoiced" : "No billable work yet");
  if (totals.length && noRateHours > 0) notes.push(`plus ${hours(noRateHours)} without a rate`);
  // Work nobody said the client of yet isn't counted anywhere above: say so, with where to do it.
  const ask = e.unassigned?.sessions || 0;
  $("o-hero-note").replaceChildren(notes.join(" · "), ...(noRate.length ? [" · ", el("a", { href: noRate.length === 1 ? `#clients/${encodeURIComponent(noRate[0].client)}` : "#clients", textContent: "Set a rate" })] : []),
    ...(ask ? [" · ", el("a", { id: "o-assign", href: "#work", textContent: `${ask} ${ask === 1 ? "session" : "sessions"} to assign` })] : []));
}

// --- Billable hours and the cycles ------------------------------------------------------------------
function facts(e) {
  const sum = (f) => e.clients.reduce((a, c) => a + f(c), 0);
  const billable = sum((c) => c.cycle.billable), manual = sum((c) => c.cycle.manual), recorded = sum((c) => c.cycle.recorded);
  const items = [["Billable", hours(billable)], ["Recorded", duration(recorded)], ["Added by hand", hours(manual)]];
  if (period === "current") items.push(["Today", hours(sum((c) => c.today.billable))]);
  $("o-facts").replaceChildren(...items.map(([k, v]) => el("div", {}, el("dt", { textContent: k }), el("dd", { className: "num", textContent: v }))));
  // The cycles: one line when every client shares one, else how many and when the next ends.
  const cycles = [...new Map(e.clients.map((c) => [`${c.cycle.from}|${c.cycle.to}`, c.cycle])).values()].sort((a, b) => a.to.localeCompare(b.to));
  $("o-cycle").textContent = cycles.length === 1 ? cycleLine(cycles[0], period === "previous") : `${cycles.length} billing cycles · ${period === "previous" ? "the last ended" : "the next ends"} ${day(period === "previous" ? cycles.at(-1).to : cycles.find((c) => c.to >= e.today)?.to ?? cycles[0].to)}`;
}

// --- Ready to bill: per currency when there are several, the currency named once ------------------
function readyRows(e) {
  const box = $("ready");
  const listed = e.clients.filter((c) => c.status !== "none");
  const idle = e.clients.filter((c) => c.status === "none");
  const currencies = [...new Set(listed.map((c) => c.currency))].sort();
  const many = currencies.length > 1;
  const row = (c) => {
    const review = el("a", { className: "btn", href: "#work", textContent: "Review work" });
    review.setAttribute("aria-label", `Review ${c.client}'s work`);
    review.addEventListener("click", () => setWork({ client: c.client, from: c.cycle.from, to: c.cycle.to }));
    const acts = [review];
    if (c.status === "ready") {
      // Without a rate there is no invoice to make, but the timesheet and work report can be.
      const rated = c.rate != null || e.hidden;
      const make = el("a", { className: "btn btn-primary", href: "#make", textContent: rated ? "Create invoice" : "Create documents" });
      make.setAttribute("aria-label", rated ? `Create ${c.client}'s invoice` : `Create ${c.client}'s documents`);
      make.addEventListener("click", () => setMake({ client: c.client, from: c.cycle.from, to: c.cycle.to }));
      acts.push(make);
    }
    const amt = e.hidden ? HIDDEN : c.cycle.unbilled.amount == null ? null : money(c.cycle.unbilled.amount, c.currency);
    const status = c.status === "invoiced" ? el("span", { className: "badge good", textContent: "Invoiced" }) : null;
    const handNote = c.cycle.manual > 0 ? ` · ${hours(c.cycle.manual)} by hand` : "";
    const hoursLine = `${hours(c.status === "invoiced" ? c.cycle.billable : c.cycle.unbilled.hours)} ${c.status === "invoiced" ? "invoiced" : "unbilled"}${handNote}`;
    return el("li", { className: "rb" },
      el("div", { className: "rb-who" }, el("b", { textContent: c.client }), el("small", { textContent: cycleLine(c.cycle, period === "previous") }), el("small", { className: "num", textContent: hoursLine })),
      el("div", { className: "rb-num" }, c.status === "invoiced" ? status : el("b", { className: "num", textContent: amt ?? hours(c.cycle.unbilled.hours) }), c.status !== "invoiced" && amt == null && !e.hidden ? el("small", { textContent: "No rate" }) : null),
      el("div", { className: "acts rb-acts" }, ...acts));
  };
  const groups = currencies.map((cur) => {
    const list = listed.filter((c) => c.currency === cur).sort((a, b) => (a.status === b.status ? (b.cycle.unbilled.amount ?? 0) - (a.cycle.unbilled.amount ?? 0) || a.client.localeCompare(b.client) : a.status === "ready" ? -1 : 1));
    return [cur, list];
  });
  $("o-ready-cur").textContent = !many && currencies.length ? `Amounts in ${currencies[0]}, before taxes` : many ? "Before taxes, per currency" : "";
  box.replaceChildren(...groups.flatMap(([cur, list]) => [many ? el("li", { className: "rb-cur", textContent: cur }) : null, ...list.map(row)].filter(Boolean)),
    ...(listed.length ? [] : [el("li", { className: "rb-empty muted", textContent: period === "previous" ? "No billable work in the last cycles." : "No billable work in these cycles yet." })]));
  $("o-idle").hidden = !idle.length || !listed.length;
  $("o-idle").textContent = idle.length ? `No billable work: ${idle.map((c) => c.client).join(", ")}` : "";
}

// --- Billable hours per day, recorded and added by hand ---------------------------------------------
function activity(e) {
  const box = $("o-chart");
  const days = e.days || [];
  const any = days.some((d) => d.recorded > 0 || d.manual > 0);
  $("o-activity").hidden = !days.length;
  if (!days.length) return;
  if (!any) { box.replaceChildren(el("p", { className: "muted small", textContent: "No billable hours in these dates." })); return; }
  const width = box.clientWidth || 600;
  const hand = days.some((d) => d.manual > 0);
  const total = days.reduce((a, d) => a + d.recorded + d.manual, 0);
  const label = (d) => day(d.date);
  const every = Math.ceil(days.length / Math.max(2, Math.floor(width / 70)));
  box.replaceChildren(
    ...(hand ? [legend([["bar", "Recorded work"], ["bar2", "Added by hand"]])] : []),
    columns(days.map((d) => ({ parts: [d.recorded, d.manual], label: label(d), tip: `${label(d)}: ${hours(d.recorded + d.manual)}${d.manual ? ` (${hours(d.manual)} added by hand)` : ""}` })),
      { label: `Billable hours per day, ${span(days[0].date, days.at(-1).date)}: ${hours(total)}`, width, height: 140, every }),
    table(["Day", "Recorded", "By hand"], days.map((d) => [label(d), hours(d.recorded), hours(d.manual)])));
}

// --- The latest documents ---------------------------------------------------------------------------
function docs(e, documents) {
  const latest = documents.slice(0, 5);
  $("o-docs").replaceChildren(...(latest.length ? latest.map((d) => el("li", {},
    el("div", {}, el("b", { textContent: d.client }), el("small", { textContent: `${span(d.from, d.to)}${d.number ? ` · Invoice ${d.number}` : ""}` })),
    el("div", { className: "doc-end" },
      d.total != null ? el("span", { className: "num", textContent: e.hidden ? HIDDEN : moneyCode(d.total, d.currency) }) : null,
      d.sent ? el("span", { className: "badge good", textContent: d.scheduled ? "Emailed on schedule" : "Emailed" }) : el("span", { className: "badge", textContent: "Made" })))) : [el("li", { className: "muted", textContent: "No documents yet." })]));
  $("o-docs-all").hidden = documents.length <= latest.length;
  $("o-docs-all").textContent = `All ${number(documents.length)} documents`;
}

function draw() {
  if (!data || $("o-body").hidden) return;
  const { e, documents } = data;
  unbilled(e); facts(e); readyRows(e); activity(e); docs(e, documents);
}
let lastWidth = 0;
new ResizeObserver(() => { const w = $("o-chart").clientWidth; if (w && Math.abs(w - lastWidth) > 8) { lastWidth = w; if (data) activity(data.e); } }).observe($("o-chart"));
