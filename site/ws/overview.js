// Overview (Professional): this billing cycle per currency and per client (GET /v1/earnings), the
// latest documents (GET /v1/documents), and the analysis below (GET /v1/analytics, site/numbers.js).
// Amounts per currency, never added across currencies; •••• when amounts are hidden.
import { $, el, call, iso, moneyCode, today, monthEnd, enc, amount, hrs, day, span, cycleName, showErr } from "/ws/core.js";
import { cycleCards, overall } from "/numbers.js";
import { setWork } from "/ws/work.js";
import { setMake } from "/ws/docs.js";

const kpi = (label, big, extra, hint) => el("div", { className: "kpi" }, el("p", { className: "label", textContent: label }), big, ...extra, hint ? el("p", { className: "hint", textContent: hint }) : null);
const big = (text, unit) => el("p", { className: "amount" }, text, unit ? el("small", { textContent: unit }) : null);

export async function show() {
  showErr($("o-err"));
  loadNumbers();
  let e, documents;
  try { [e, { documents }] = await Promise.all([call("GET", "/v1/earnings"), call("GET", "/v1/documents")]); } catch (x) { return showErr($("o-err"), x); }
  const empty = !e.clients.length;
  $("o-start").hidden = !empty;
  $("kpis").hidden = $("o-split").hidden = empty;
  if (empty) return;

  // Unbilled per currency (the largest first), billable hours across the cycles, today.
  const totals = [...e.totals].sort((a, b) => (b.cycle.unbilled ?? 0) - (a.cycle.unbilled ?? 0));
  const [first, ...more] = totals;
  const unbilled = e.hidden ? big("••••") : first?.cycle.unbilled == null ? big("—") : big(new Intl.NumberFormat(undefined, { style: "currency", currency: first.currency, currencyDisplay: "narrowSymbol" }).format(first.cycle.unbilled), first.currency);
  const cycleHours = e.clients.reduce((a, c) => a + c.cycle.billable, 0);
  const todayHours = e.clients.reduce((a, c) => a + c.today.billable, 0), todayRec = e.clients.reduce((a, c) => a + c.today.recorded, 0);
  $("kpis").replaceChildren(
    kpi("Unbilled · current cycles", unbilled, e.hidden ? [] : more.filter((t) => t.cycle.unbilled != null).map((t) => el("p", { className: "more-amounts", textContent: moneyCode(t.cycle.unbilled, t.currency) })), "Before taxes"),
    kpi("Billable hours", big(hrs(cycleHours)), [], `Across ${e.clients.length} client ${e.clients.length === 1 ? "cycle" : "cycles"}`),
    kpi("Today", big(hrs(todayHours)), [], todayRec ? `${hrs(todayRec)} recorded` : "Nothing recorded today"));

  // Ready to bill: each client's cycle, with the way to review its work and make its documents.
  $("ready").replaceChildren(...e.clients.map((c) => {
    const review = el("a", { className: "btn btn-sm", href: "#work", textContent: "Review" });
    review.setAttribute("aria-label", `Review ${c.client}'s work`);
    review.addEventListener("click", () => setWork({ client: c.client, from: c.cycle.from, to: c.cycle.to }));
    const make = el("a", { className: "btn btn-sm", href: "#make", textContent: "Make" });
    make.setAttribute("aria-label", `Make ${c.client}'s documents`);
    make.addEventListener("click", () => setMake({ client: c.client, from: c.cycle.from, to: c.cycle.to }));
    const unbilledText = e.hidden ? "••••" : c.cycle.unbilled.amount == null ? null : moneyCode(c.cycle.unbilled.amount, c.currency);
    return el("tr", {},
      el("td", { className: "c-who c-first" }, el("b", { textContent: c.client })),
      el("td", { className: "c-wide muted", textContent: `${cycleName(c.cycle)} · ends ${day(c.cycle.to)}` }),
      el("td", { className: "n", textContent: hrs(c.cycle.billable), dataset: { label: "Billable" } }),
      el("td", { className: "n c-end", textContent: unbilledText ?? hrs(c.cycle.unbilled.hours), dataset: { label: "Unbilled" } }),
      el("td", { className: "c-act c-push" }, el("div", { className: "acts" }, review, make)));
  }));

  // The latest documents, with whether they were emailed.
  $("o-docs").replaceChildren(...(documents.length ? documents.slice(0, 4).map((d) => el("li", {},
    el("div", {}, el("b", { textContent: d.client }), el("small", { textContent: `${span(d.from, d.to)}${d.number ? ` · Invoice ${d.number}` : ""}` })),
    d.sent ? el("span", { className: "badge good", textContent: d.scheduled ? "Emailed on schedule" : "Emailed" }) : el("span", { className: "badge", textContent: "Made" }))) : [el("li", { className: "muted", textContent: "No documents yet." })]));
}

// --- Analysis (GET /v1/analytics): the last twelve months by default (the API takes 400 days) ---
$("n-from").value = iso(new Date(today.getFullYear(), today.getMonth() - 11, 1)); $("n-to").value = monthEnd;
$("n-filter").addEventListener("change", loadNumbers);
$("n-filter").addEventListener("submit", (e) => e.preventDefault());
let numbers = null;
export async function loadNumbers() {
  showErr($("n-err"));
  const [from, to, client] = [$("n-from").value, $("n-to").value, $("n-client").value];
  if (!from || !to) return;
  if (to < from) return showErr($("n-err"), new Error("From must come before To."));
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 400) return showErr($("n-err"), new Error("Choose at most 400 days."));
  try { numbers = await call("GET", `/v1/analytics?from=${from}&to=${to}${client ? "&client=" + enc(client) : ""}`); draw(); } catch (e) { showErr($("n-err"), e); }
}
function draw() {
  const box = $("analysis");
  if (!numbers || box.closest("[data-view]").hidden) return;
  const width = box.clientWidth;
  cycleCards($("n-cycle"), numbers, width);
  overall($("n-overall"), $("n-clients"), numbers, width);
}
let lastWidth = 0;
new ResizeObserver(() => { const w = $("analysis").clientWidth; if (w && Math.abs(w - lastWidth) > 8) { lastWidth = w; draw(); } }).observe($("analysis"));
