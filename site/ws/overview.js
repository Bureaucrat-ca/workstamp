// Overview (Professional), the first screen: where you stand. In order: the billing period's
// figures (unbilled per currency, never added across currencies; billable, invoiced; recorded,
// added by hand, days worked; each leads to its work); what needs doing (sessions to assign);
// this week's recorded hours per day; work by client; recent work, by day; billing (clients ready
// to bill, those invoiced, the latest documents); what the account knows of the recording
// (computers connected, the latest session received). On a phone: figures, to do, the week,
// recent work, billing, clients, recording.
// Data: GET /v1/earnings?period= (lib/earnings.mjs), GET /v1/documents, GET /v1/entries (recent
// days and the week shown; site/ws/days.js counts overlapping sessions once). Amounts are before
// taxes; •••• when hidden. Work added by hand is billable but never shown as recorded.
import { $, el, call, enc, iso, me, session, showErr, time } from "/ws/core.js";
import { money, moneyParts, hours, day, span, cycleLine, number, weekdays, DASH } from "/ws/format.js";
import { columns, legend, table } from "/ws/charts.js";
import { daySummary, stretches } from "/ws/days.js";
import { knowEntry, setWork } from "/ws/work.js";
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
  let e, documents, recent;
  const today = iso(new Date());
  try {
    [e, { documents }, { entries: recent }] = await Promise.all([call("GET", `/v1/earnings${period === "previous" ? "?period=previous" : ""}`), call("GET", "/v1/documents"),
      call("GET", `/v1/entries?from=${[plusDays(today, -13), mondayOf(today)].sort()[0]}&to=${today}`)]);
  }
  catch (x) { if (ticket === loading) { shownFor = null; state("failed", x); } return; }
  if (ticket !== loading) return;
  shownFor = period;
  if (!e.clients.length) { startStatus(); return state("start"); }
  data = { e, documents, recent };
  week = { from: mondayOf(today), list: recent };
  state("ready");
  draw();
}

const sum = (e, f) => e.clients.reduce((a, c) => a + f(c), 0);
const cyclesFrom = (e) => e.clients.map((c) => c.cycle.from).sort()[0];
const cyclesTo = (e) => e.clients.map((c) => c.cycle.to).sort().at(-1);
// A figure that leads to its work.
const figLink = (text, href, go) => { const a = el("a", { className: "hero-link", href, textContent: text }); if (go) a.addEventListener("click", go); return a; };
const dateOf = (d) => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const plusDays = (d, n) => { const x = dateOf(d); x.setDate(x.getDate() + n); return iso(x); };
const mondayOf = (d) => plusDays(d, -((dateOf(d).getDay() + 6) % 7));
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
  // The amount leads to the work it is for: billable work on no invoice, in the cycles' dates.
  const unbilled = el("a", { className: "hero-link amts", href: "#work/list", ariaLabel: "Unbilled work" }, ...box.childNodes);
  unbilled.addEventListener("click", () => setWork({ client: "", from: cyclesFrom(e), to: e.today, status: "billable" }));
  box.replaceChildren(unbilled);
  box.querySelectorAll(".big").forEach((b) => b.classList.toggle("zero", !e.hidden && !totals.length));

  const open = sum(e, (c) => c.cycle.unbilled.hours);
  $("o-unbilled-hours").textContent = `${hours(open)} unbilled`;
  // The cycle's totals, apart from what is still unbilled: billable hours, and what was invoiced
  // per currency (only the currencies that have some).
  $("o-hours-h").textContent = period === "previous" ? "Last cycle" : "This cycle";
  const invoiced = e.hidden ? [] : e.totals.filter((t) => t.cycle.invoiced > 0);
  $("o-totals").replaceChildren(
    el("div", {}, el("dt", { textContent: "Billable" }), el("dd", { className: "num", id: "o-billable" }, figLink(hours(sum(e, (c) => c.cycle.billable)), "#work/list", () => setWork({ client: "", from: cyclesFrom(e), to: e.today })))),
    ...invoiced.map((t) => el("div", {}, el("dt", { textContent: "Invoiced" }), el("dd", { className: "num", textContent: money(t.cycle.invoiced, t.currency) }))));
  const worked = (e.days || []).filter((d) => d.recorded + d.manual > 0).length;
  const items = [["Recorded", figLink(hours(sum(e, (c) => c.cycle.recorded)), `#work/${period === "current" ? e.today : cyclesTo(e)}`)], ["Added by hand", hours(sum(e, (c) => c.cycle.manual))],
    ["Days worked", figLink(number(worked), "#overview/analytics/time")]];
  if (period === "current") items.push(["Today", figLink(hours(sum(e, (c) => c.today.billable)), `#work/${e.today}`)]);
  $("o-facts").replaceChildren(...items.map(([k, v]) => el("div", {}, el("dt", { textContent: k }), el("dd", { className: "num" }, v))));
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
  // Without a rate there is no invoice to make, but the timesheet can be.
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

// --- The week: recorded hours per day (overlapping sessions once), work added by hand on top ------
let week = null;
$("o-week-prev").addEventListener("click", () => moveWeek(-7));
$("o-week-next").addEventListener("click", () => moveWeek(7));
async function moveWeek(n) {
  const from = plusDays(week.from, n);
  if (from > mondayOf(iso(new Date()))) return;
  try { const { entries } = await call("GET", `/v1/entries?from=${from}&to=${plusDays(from, 6)}`); week = { from, list: entries }; drawWeek(); }
  catch (x) { showErr($("o-err"), x); }
}
function drawWeek() {
  if (!week) return;
  const today = iso(new Date()), days = [0, 1, 2, 3, 4, 5, 6].map((i) => plusDays(week.from, i)), wd = weekdays();
  const per = days.map((d) => {
    const list = week.list.filter((e) => e.date === d), s = daySummary(d, list);
    return { d, recorded: s.recorded, hand: list.filter((e) => e.kind === "manual" && e.billable).reduce((a, e) => a + e.hours, 0) };
  });
  const rec = per.reduce((a, x) => a + x.recorded, 0), hand = per.reduce((a, x) => a + x.hand, 0);
  const current = week.from === mondayOf(today);
  $("o-week-h").textContent = current ? "This week" : `Week of ${day(week.from)}`;
  $("o-week-total").textContent = `${hours(rec)} recorded${hand ? ` · ${hours(hand)} by hand` : ""}`;
  $("o-week-next").disabled = current;
  const box = $("o-week-chart"), width = Math.min(box.clientWidth || 520, 640);
  box.replaceChildren(
    ...(hand ? [legend([["bar", "Recorded"], ["bar2", "Added by hand"]])] : []),
    columns(per.map((x, i) => ({ parts: [x.recorded, x.hand], label: width < 440 ? wd[i] : `${wd[i]} ${+x.d.slice(8)}`, href: `#work/${x.d}`,
      tip: `${day(x.d)}: ${hours(x.recorded)} recorded${x.hand ? `, ${hours(x.hand)} added by hand` : ""}` })),
      { label: `Recorded hours per day, week of ${day(week.from)}`, width, height: 130, current: days.indexOf(today) }),
    table(["Day", "Recorded", "By hand"], per.map((x) => [day(x.d), hours(x.recorded), hours(x.hand)])));
}

// --- Work by client in the cycles: recorded, billable and unbilled; work not yet assigned ---------
function byClient(e) {
  const list = e.clients.filter((c) => c.cycle.recorded > 0 || c.cycle.billable > 0).sort((a, b) => b.cycle.recorded + b.cycle.manual - (a.cycle.recorded + a.cycle.manual) || a.client.localeCompare(b.client));
  const top = Math.max(1e-9, ...list.map((c) => c.cycle.recorded + c.cycle.manual));
  const rows = list.map((c) => {
    const bill = c.cycle.billable, amt = e.hidden ? HIDDEN : c.cycle.unbilled.amount ? `${money(c.cycle.unbilled.amount, c.currency)} unbilled` : null;
    const a = el("a", { href: `#work/${e.today}` },
      el("b", { textContent: c.client }), el("span", { className: "num", textContent: hours(c.cycle.recorded) }),
      el("span", { className: "meter" }, el("i", { style: `width:${((c.cycle.recorded + c.cycle.manual) / top) * 100}%` })),
      el("small", { textContent: [`${hours(bill)} billable`, c.cycle.manual ? `${hours(c.cycle.manual)} by hand` : null, amt].filter(Boolean).join(" · ") }));
    a.setAttribute("aria-label", `${c.client}: ${hours(c.cycle.recorded)} recorded, ${hours(bill)} billable`);
    a.addEventListener("click", () => setWork({ client: c.client }));
    return el("li", {}, a);
  });
  const ask = e.unassigned?.sessions || 0;
  if (ask) rows.push(el("li", { className: "ask" }, el("a", { href: "#work/assign" }, el("b", { textContent: "Unassigned" }), el("span", { className: "num", textContent: `${number(ask)} ${ask === 1 ? "session" : "sessions"}` }))));
  $("o-cl-rows").replaceChildren(...(rows.length ? rows : [el("li", { className: "muted small", style: "padding:14px 16px", textContent: "No work in these cycles yet." })]));
}

// --- Recent work: the latest entries of the last two weeks, by day; each opens its own screen -----
const SOURCE = { "claude-code": "Claude Code", codex: "Codex" };
const sourceOf = (e) => (e.kind === "manual" ? "Added by hand" : `${SOURCE[e.agent] || "Recorded"}${e.imported ? " · imported" : ""}`);
const whenOf = (e) => { if (e.kind === "manual") return null; const s = stretches(e); return s.length ? `${time(s[0][0])} – ${time(s.at(-1)[1])}` : e.start && e.end ? `${time(e.start)} – ${time(e.end)}` : null; };
const clientOf = (e) => (e.client === null ? "Unassigned" : e.client === false ? "Not client work" : e.client);
function recentWork(list) {
  const latest = [...list].sort((x, y) => (y.date + (y.end || "~")).localeCompare(x.date + (x.end || "~"))).slice(0, 10);
  if (!latest.length) return $("o-recent-rows").replaceChildren(el("p", { className: "none muted small", textContent: "No work in the last two weeks." }));
  const out = [];
  for (const d of [...new Set(latest.map((e) => e.date))]) {
    out.push(el("h3", {}, el("a", { href: `#work/${d}`, textContent: day(d) })));
    out.push(el("ul", {}, ...latest.filter((e) => e.date === d).map((e) => {
      const billed = e.billable ? e.hours : 0, rec = e.kind === "manual" ? null : e.recorded;
      const a = el("a", { className: "e", href: `#entry/${enc(e.key)}` },
        el("span", { className: "d", textContent: e.description || "(no description)" }), el("span", { className: "h", textContent: e.billable ? hours(billed) : "not billed" }),
        el("small", { textContent: [whenOf(e), clientOf(e), sourceOf(e)].filter(Boolean).join(" · ") }),
        el("small", { className: "r", textContent: rec != null && (!e.billable || Math.round(rec * 100) !== Math.round(billed * 100)) ? `${hours(rec)} recorded` : "" }));
      a.addEventListener("click", () => knowEntry(e));
      return el("li", {}, a);
    })));
  }
  $("o-recent-rows").replaceChildren(...out);
}

// --- What the account knows of the recording: computers connected, the latest session received.
// Nothing more is claimed: the account doesn't know when a computer last synced or whether its
// agent's hooks run.
function recording(list) {
  const latest = list.filter((e) => e.kind !== "manual" && e.end).map((e) => e.end).sort().at(-1);
  const n = me.computers || 0;
  $("o-status").replaceChildren(
    n ? el("a", { href: "#settings/connections", textContent: `${number(n)} ${n === 1 ? "computer" : "computers"} connected` }) : el("span", {}, "No computer connected · ", el("a", { href: "/docs/install", textContent: "Install the plugin" })),
    latest ? el("span", { textContent: `Latest session received: ${day(iso(new Date(latest)))}, ${time(latest)}` }) : el("span", { textContent: "No session in the last two weeks" }));
}
function startStatus() {
  const n = me.computers || 0;
  $("o-start-status").textContent = n ? `${number(n)} ${n === 1 ? "computer" : "computers"} connected; no work recorded yet.` : "No computer connected yet.";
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
  const { e, documents, recent } = data;
  summary(e); todo(e); clientRows(e); drawWeek(); byClient(e); recentWork(recent); docs(e, documents); recording(recent);
}
let lastWidth = 0;
new ResizeObserver(() => { const w = $("o-week-chart").clientWidth; if (w && Math.abs(w - lastWidth) > 8) { lastWidth = w; drawWeek(); } }).observe($("o-week-chart"));
