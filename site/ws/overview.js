// Overview (Professional), the first screen. In order: the billing period (this cycle or the last
// one); the summary (unbilled earnings per currency, never added across currencies, with their
// hours; the cycle's billable hours and invoiced amounts apart; recorded time, work added by hand
// and today under them); what needs doing (sessions
// to assign); clients ready to bill, then those already invoiced; billable hours per day; the
// latest documents. Analytics (#overview/analytics, site/ws/analysis.js) from the chart's heading.
// Data: GET /v1/earnings?period= (lib/earnings.mjs) and GET /v1/documents. Amounts are before
// taxes; •••• when hidden. Work added by hand is billable but never shown as recorded.
import { $, el, call, enc, session, showErr } from "/ws/core.js";
import { money, moneyParts, hours, day, span, cycleLine, number, DASH } from "/ws/format.js";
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

const sum = (e, f) => e.clients.reduce((a, c) => a + f(c), 0);
const amountLine = (text, code, more) => el("p", { className: ["hero-amt", more ? "more" : "", text.length > 12 ? "long" : ""].join(" ").trim() }, el("span", { className: "big num", textContent: text }), code ? el("span", { className: "code", textContent: code }) : null);

// --- The summary: unbilled per currency and billable hours lead; the rest is their breakdown ------
function summary(e) {
  // Alphabetical: amounts in different currencies can't be ranked against each other.
  const totals = e.totals.filter((t) => t.cycle.unbilled > 0);
  const box = $("o-amounts");
  if (e.hidden) box.replaceChildren(amountLine(HIDDEN));
  else if (totals.length) box.replaceChildren(...totals.map((t) => amountLine(...moneyParts(t.cycle.unbilled, t.currency), totals.length > 1)));
  else if (sum(e, (c) => c.cycle.unbilled.hours) > 0) box.replaceChildren(amountLine(DASH)); // unbilled work, none of it with a rate
  else box.replaceChildren(amountLine(...moneyParts(0, e.totals[0]?.currency || "CAD")));
  box.querySelectorAll(".big").forEach((b) => b.classList.toggle("zero", !e.hidden && !totals.length));

  const open = sum(e, (c) => c.cycle.unbilled.hours);
  $("o-unbilled-hours").textContent = `${hours(open)} unbilled`;
  // The cycle's totals, apart from what is still unbilled: billable hours, and what was invoiced
  // per currency (only the currencies that have some).
  $("o-hours-h").textContent = period === "previous" ? "Last cycle" : "This cycle";
  const invoiced = e.hidden ? [] : e.totals.filter((t) => t.cycle.invoiced > 0);
  $("o-totals").replaceChildren(
    el("div", {}, el("dt", { textContent: "Billable" }), el("dd", { className: "num", id: "o-billable", textContent: hours(sum(e, (c) => c.cycle.billable)) })),
    ...invoiced.map((t) => el("div", {}, el("dt", { textContent: "Invoiced" }), el("dd", { className: "num", textContent: money(t.cycle.invoiced, t.currency) }))));
  const items = [["Recorded", hours(sum(e, (c) => c.cycle.recorded))], ["Added by hand", hours(sum(e, (c) => c.cycle.manual))]];
  if (period === "current") items.push(["Today", hours(sum(e, (c) => c.today.billable))]);
  $("o-facts").replaceChildren(...items.map(([k, v]) => el("div", {}, el("dt", { textContent: k }), el("dd", { className: "num", textContent: v }))));
  // The cycles: one line when every client shares one, else how many and when the next ends.
  const cycles = [...new Map(e.clients.map((c) => [`${c.cycle.from}|${c.cycle.to}`, c.cycle])).values()].sort((a, b) => a.to.localeCompare(b.to));
  $("o-cycle").textContent = cycles.length === 1 ? cycleLine(cycles[0], period === "previous") : `${cycles.length} billing cycles · ${period === "previous" ? "the last ended" : "the next ends"} ${day(period === "previous" ? cycles.at(-1).to : cycles.find((c) => c.to >= e.today)?.to ?? cycles[0].to)}`;
}

// --- What needs doing: work nobody gave a client yet isn't counted anywhere above ---------------
function todo(e) {
  const ask = e.unassigned?.sessions || 0;
  $("o-todo").hidden = !ask;
  if (!ask) return $("o-todo").replaceChildren();
  const go = el("a", { id: "o-assign", className: "btn", href: "#work/assign", textContent: "Assign" });
  go.setAttribute("aria-label", `Assign ${ask} ${ask === 1 ? "session" : "sessions"} to clients`);
  const from = e.clients.map((c) => c.cycle.from).sort()[0];
  go.addEventListener("click", () => setWork({ client: "", from, to: e.today }));
  $("o-todo").replaceChildren(el("li", {}, el("span", { textContent: `${number(ask)} ${ask === 1 ? "session" : "sessions"} to assign` }), go));
}

// --- Clients: ready to bill, then already invoiced ------------------------------------------------
function review(c) {
  const a = el("a", { className: "btn", href: "#work", textContent: "Review work" });
  a.setAttribute("aria-label", `Review ${c.client}'s work`);
  a.addEventListener("click", () => setWork({ client: c.client, from: c.cycle.from, to: c.cycle.to }));
  return a;
}
const who = (c, line) => el("div", { className: "rb-who" }, el("b", { textContent: c.client }), el("small", { textContent: cycleLine(c.cycle, period === "previous") }), el("small", { className: "num", textContent: line }));

function readyRow(e, c) {
  // Without a rate there is no invoice to make, but the timesheet and work report can be.
  const rated = c.rate != null || c.billing === "fixed" || e.hidden;
  const make = el("a", { className: "btn btn-primary", href: "#make", textContent: rated ? "Create invoice" : "Create documents" });
  make.setAttribute("aria-label", rated ? `Create ${c.client}'s invoice` : `Create ${c.client}'s documents`);
  make.addEventListener("click", () => setMake({ client: c.client, from: c.cycle.from, to: c.cycle.to }));
  const num = e.hidden ? el("b", { className: "num", textContent: HIDDEN })
    : c.cycle.unbilled.amount != null ? el("b", { className: "num", textContent: money(c.cycle.unbilled.amount, c.currency) })
    : el("a", { className: "setrate", href: `#clients/${enc(c.client)}/rate`, textContent: "Set rate", ariaLabel: `Set ${c.client}'s rate` });
  const line = `${hours(c.cycle.unbilled.hours)} unbilled${c.cycle.manual > 0 ? ` · ${hours(c.cycle.manual)} by hand` : ""}`;
  return el("li", { className: "rb" }, who(c, line), el("div", { className: "rb-num" }, num), el("div", { className: "acts rb-acts" }, review(c), make));
}

function invoicedRow(e, c) {
  const amt = e.hidden ? HIDDEN : c.cycle.invoiced.amount != null ? money(c.cycle.invoiced.amount, c.currency) : "";
  const line = `${hours(c.cycle.billable)} · ${number(c.cycle.invoiced.count)} ${c.cycle.invoiced.count === 1 ? "invoice" : "invoices"}`;
  // The whole row reviews the work: nothing more to make for it.
  const a = el("a", { className: "rb rb-link", href: "#work", ariaLabel: `Review ${c.client}'s work` }, who(c, line), el("div", { className: "rb-num" }, el("b", { className: "num", textContent: amt })), chevron());
  a.addEventListener("click", () => setWork({ client: c.client, from: c.cycle.from, to: c.cycle.to }));
  return el("li", {}, a);
}
const chevron = () => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "i chev"); s.setAttribute("aria-hidden", "true"); s.innerHTML = '<path d="m9 6 6 6-6 6"/>'; return s; };

function clientRows(e) {
  // By currency, then the largest amount first.
  const order = (a, b) => a.currency.localeCompare(b.currency) || (b.cycle.unbilled.amount ?? 0) - (a.cycle.unbilled.amount ?? 0) || a.client.localeCompare(b.client);
  const ready = e.clients.filter((c) => c.status === "ready").sort(order);
  const invoiced = e.clients.filter((c) => c.status === "invoiced").sort(order);
  const idle = e.clients.filter((c) => c.status === "none");
  $("ready").replaceChildren(...(ready.length ? ready.map((c) => readyRow(e, c)) : [el("li", { className: "rb-empty muted", textContent: invoiced.length ? "Everything is invoiced." : "No billable work yet." })]));
  $("invoiced").replaceChildren(...invoiced.map((c) => invoicedRow(e, c)));
  $("o-invoiced").hidden = !invoiced.length;
  $("o-idle").hidden = !idle.length || !(ready.length + invoiced.length);
  $("o-idle").textContent = idle.length ? `No billable work: ${idle.map((c) => c.client).join(", ")}` : "";
}

// --- Billable hours per day, recorded and added by hand ---------------------------------------------
function activity(e) {
  const box = $("o-chart");
  const days = e.days || [];
  const any = days.some((d) => d.recorded > 0 || d.manual > 0);
  $("o-activity").hidden = !days.length;
  if (!days.length) return;
  if (!any) { box.replaceChildren(el("p", { className: "muted small", textContent: "No billable hours yet." })); return; }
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

// --- The latest documents; none yet: the way to the first -----------------------------------------
function docs(e, documents) {
  const latest = documents.slice(0, 5);
  const first = e.clients.find((c) => c.status === "ready");
  const start = () => {
    const a = el("a", { className: "btn", href: "#make", textContent: "Create documents" });
    if (first) a.addEventListener("click", () => setMake({ client: first.client, from: first.cycle.from, to: first.cycle.to }));
    return a;
  };
  // Compact: the invoice's number (else the client), the client and dates, the total; each opens
  // the document in the history. Emailed says so; nothing more to say for the rest.
  $("o-docs").replaceChildren(...(latest.length ? latest.map((d) => el("li", {}, el("a", { href: `#documents/${enc(d.id)}` },
    el("div", {}, el("b", { textContent: d.number ? `Invoice ${d.number}` : d.client }), el("small", { textContent: `${d.number ? `${d.client} · ` : ""}${span(d.from, d.to)}` })),
    el("div", { className: "doc-end" },
      d.total != null ? el("span", { className: "num", textContent: e.hidden ? HIDDEN : money(d.total, d.currency) }) : null,
      d.sent ? el("span", { className: "badge good", textContent: "Emailed" }) : null, chevron())))) : [el("li", { className: "none" }, el("span", { className: "muted", textContent: "No documents yet." }), first ? start() : null)]));
  $("o-docs-all").hidden = documents.length <= latest.length;
  $("o-docs-all").textContent = `All ${number(documents.length)} documents`;
}

function draw() {
  if (!data || $("o-body").hidden) return;
  const { e, documents } = data;
  summary(e); todo(e); clientRows(e); activity(e); docs(e, documents);
}
let lastWidth = 0;
new ResizeObserver(() => { const w = $("o-chart").clientWidth; if (w && Math.abs(w - lastWidth) > 8) { lastWidth = w; if (data) activity(data.e); } }).observe($("o-chart"));
