// Documents (Professional). History: what was made (GET /v1/documents), whether it was emailed to
// you, and Resend; each client's delivery schedule. Create: a client's dates, the entries to
// leave out, which documents, a preview of the invoice as its PDF writes it (POST /v1/documents,
// preview: true), then Make (downloads them) and Email to me. Documents go to you only.
import { $, el, call, me, enc, monthStart, monthEnd, clients, money, hrs, day, span, showErr, say, download, resendButton } from "/ws/core.js";
import { setWork } from "/ws/work.js";

const CYCLE = { week: "Every week", "2weeks": "Every 2 weeks", month: "Every month", off: "Off" };
export const cycleText = (c) => CYCLE[c.cycle || "month"];

// --- History ------------------------------------------------------------------------------------
$("d-filter").addEventListener("change", showHistory);
$("d-filter").addEventListener("submit", (e) => e.preventDefault());
// at: a document's id (#documents/<id>, from the Work log's Invoiced chip): shown, marked.
export async function showHistory(at) {
  showErr($("d-err"));
  if (typeof at === "string") { $("d-client").value = ""; $("d-sent").value = ""; }
  let documents;
  try { ({ documents } = await call("GET", "/v1/documents")); } catch (e) { return showErr($("d-err"), e); }
  const client = $("d-client").value, sent = $("d-sent").value;
  const list = documents.filter((d) => (!client || d.client === client) && (!sent || (sent === "none" ? !d.sent : sent === "scheduled" ? d.sent && d.scheduled : d.sent && !d.scheduled)));
  $("d-rows").replaceChildren(...list.map((d) => el("tr", { dataset: { id: d.id }, className: d.id === at ? "hl" : "" },
    el("td", { className: "c-who c-first" }, el("b", { textContent: d.client }), el("small", { className: "nw", textContent: span(d.from, d.to), title: `${d.from} to ${d.to}` })),
    el("td", { className: "nw", textContent: d.number || "—", dataset: { label: "Invoice" } }),
    el("td", { className: "n c-end", textContent: me.hide ? "••••" : d.total == null ? "—" : money(d.total, d.currency) }),
    el("td", { className: "nw", textContent: day(d.made), title: d.made.slice(0, 10), dataset: { label: "Made" } }),
    // Who it went to and when; Resend only once it was emailed.
    el("td", { className: "c-sent" }, d.sent ? [el("span", { className: "badge good", title: d.sent.at.slice(0, 10), textContent: `${d.scheduled ? "On schedule" : "Emailed"} ${day(d.sent.at)}` }), el("small", { textContent: `Emailed to ${d.sent.to}` })] : el("span", { className: "badge", textContent: "Not emailed" })),
    el("td", { className: "c-act c-push" }, d.sent ? resendButton(d.client, d.from, d.to, (m) => { say($("d-status"), m); showHistory(); }, (e) => showErr($("d-err"), e)) : null))));
  $("d-rows").closest(".box").hidden = !list.length;
  $("d-none").hidden = list.length > 0;
  $("d-rows").querySelector("tr.hl")?.scrollIntoView({ block: "center" });
  // None: the way to the first one, or to a client to make it for.
  const filtered = documents.length > 0;
  $("d-none-t").textContent = filtered ? "No documents match." : "No documents yet.";
  $("d-none-acts").replaceChildren(...(filtered ? [] : clients.length ? [el("a", { className: "btn btn-primary", href: "#make", textContent: "Create documents" })] : [el("a", { className: "btn btn-primary", href: "#clients", textContent: "Add a client" })]));
  $("d-none-acts").hidden = filtered;
  $("d-sched").replaceChildren(...(clients.length ? clients.map((c) => el("li", {},
    el("span", {}, el("b", { textContent: c.name }), el("small", { textContent: c.cycle === "off" ? "No email" : `${cycleText(c)}${c.sendDaysBefore ? `, ${c.sendDaysBefore} ${c.sendDaysBefore === 1 ? "day" : "days"} early` : ", when the cycle ends"}` })),
    el("a", { className: "btn btn-sm", href: `#clients/${enc(c.name)}`, textContent: "Change", ariaLabel: `Change ${c.name}'s delivery` }))) : [el("li", { className: "muted", textContent: "No clients yet." })]));
}

// --- Create -------------------------------------------------------------------------------------
$("m-from").value = monthStart; $("m-to").value = monthEnd;
const excluded = new Set();
let boxes = new Map();
$("m-range").addEventListener("change", () => { excluded.clear(); loadMake(); });
$("m-range").addEventListener("submit", (e) => e.preventDefault());
const range = () => ({ client: $("m-client").value, from: $("m-from").value, to: $("m-to").value, exclude: [...excluded] });

// Opens Create on a client's dates (Overview's Make, the work log's Create documents).
export function setMake({ client, from, to }) {
  if (client) $("m-client").value = client;
  if (from) $("m-from").value = from;
  if (to) $("m-to").value = to;
  excluded.clear();
}
export const showMake = () => loadMake();

async function loadMake() {
  showErr($("m-err")); say($("m-status")); $("m-send").hidden = true;
  const r = range();
  $("m-sub").textContent = r.client;
  if (!r.client || !r.from || !r.to) { $("m-rows").replaceChildren(); paper(null); return; }
  try {
    const { entries } = await call("GET", `/v1/entries?from=${r.from}&to=${r.to}&client=${enc(r.client)}`);
    boxes = new Map();
    $("m-rows").replaceChildren(...entries.map((e) => {
      // Only billable work of more than 0 h goes into a document (lib/paperwork.mjs: makeDoc):
      // the rest is shown, never counted as included.
      const none = !(e.billable && e.hours > 0);
      const box = el("input", { type: "checkbox", checked: !none && !excluded.has(e.key), disabled: none });
      box.setAttribute("aria-label", none ? `${e.date}: ${e.description || "work"}, not on documents` : `Include ${e.date}: ${e.description || "work"}`);
      box.addEventListener("change", () => { box.checked ? excluded.delete(e.key) : excluded.add(e.key); preview(); });
      if (!none) boxes.set(e.key, box);
      return el("tr", {}, el("td", { className: "c-first" }, box), el("td", { className: "nw c-date", textContent: day(e.date), title: e.date }),
        el("td", { className: "c-wide", textContent: e.description + (none ? (e.billable ? " (0 h, not on documents)" : " (not billed, not on documents)") : "") }), el("td", { className: "n c-end", textContent: hrs(e.hours) }));
    }));
    $("m-none").hidden = entries.length > 0;
    $("m-none-work").onclick = () => setWork({ client: r.client, from: r.from, to: r.to });
    await preview();
  } catch (e) { showErr($("m-err"), e); }
}

// The invoice as it will be: its words and figures as its PDF writes them (POST /v1/documents,
// preview: true: invoice, lib/documents.mjs: invoiceText), laid out like the PDF; nothing saved
// or numbered. PDF downloads that preview's PDF.
async function preview() {
  showErr($("m-err"));
  try { paper(await call("POST", "/v1/documents", { ...range(), preview: true })); } catch (e) { paper(null); showErr($("m-err"), e); }
}
$("m-pdf").addEventListener("click", async () => {
  showErr($("m-err"));
  $("m-pdf").disabled = true;
  try { (await call("POST", "/v1/documents", { ...range(), make: ["invoice"], preview: "files" })).files.forEach(download); } catch (e) { showErr($("m-err"), e); }
  $("m-pdf").disabled = false;
});
const HIDDEN = "••••";
function paper(p) {
  // Work on another invoice is left out (lib/api.mjs: documents): unticked, and counted in one line.
  const n = p?.alreadyInvoiced || 0;
  $("m-left").textContent = n ? `${n} ${n === 1 ? "session" : "sessions"} already invoiced, left out` : "";
  $("m-left").hidden = !n;
  if (p) { const kept = new Set(p.lines.map((l) => l.key)); for (const [key, box] of boxes) if (!excluded.has(key) && !kept.has(key)) { box.checked = false; box.disabled = true; } }
  const v = p?.invoice;
  $("m-pdf").hidden = !v;
  $("m-paper").hidden = !v;
  if (!v) { $("m-lines").replaceChildren(); $("m-totals").replaceChildren(); $("m-total").hidden = true; return; }
  // Amounts hidden (Settings): every figure in money shows as ••••.
  const withRate = "rate" in v.head, fee = v.fee;
  const cash = (s) => (me.hide && (withRate || fee) && s ? HIDDEN : s);
  const text = (id, t) => { $(id).textContent = t || ""; };
  text("m-name", v.from.name); text("m-about", v.from.about.join("\n")); text("m-title", v.title);
  $("m-facts").replaceChildren(...v.facts.flatMap(([k, x]) => [el("dt", { textContent: k }), el("dd", { textContent: x })]));
  text("m-to-l", v.to.label); text("m-billto", v.to.name); text("m-to-lines", v.to.lines.join("\n"));
  text("m-period-l", v.period.label); text("m-period", v.period.text);
  text("m-due-l", v.due.label); text("m-due", cash(v.due.amount)); text("m-due-note", v.due.note);
  // A fixed fee: its lines (words, dates, share, the month's fee, amount), then the work in hours.
  $("m-fee").hidden = !fee;
  $("m-work-l").hidden = !fee?.label;
  $("m-fee").replaceChildren(...(fee ? [el("div", { className: "inv-row inv-th", ariaHidden: "true" }, ...[["text", "description"], ["share", "share"], ["monthly", "monthly"], ["amount", "amount"]].map(([c, k]) => el("span", { className: `l-${c}`, textContent: fee.head[k] }))),
    ...fee.lines.map((l) => el("div", { className: "inv-row line" }, el("span", { className: "l-text" }, l.text, el("small", { textContent: l.dates })),
      el("span", { className: "l-share", textContent: l.share }), el("span", { className: "l-monthly", textContent: cash(l.monthly) }), el("span", { className: "l-amount", textContent: cash(l.amount) })))] : []));
  text("m-work-l", fee?.label);
  $("m-lines").classList.toggle("norate", !withRate);
  const cells = (l, fig = cash) => [el("span", { className: "l-date", textContent: l.date }), el("span", { className: "l-text" }, l.text, l.detail ? el("small", { textContent: l.detail }) : null, l.tag ? el("span", { className: "l-tag", textContent: l.tag }) : null),
    el("span", { className: "l-hours", textContent: l.hours }), ...(withRate ? [el("span", { className: "l-rate", textContent: fig(l.rate) }), el("span", { className: "l-amount", textContent: fig(l.amount) })] : [])];
  // A fixed fee's invoice with no work has no work table at all.
  $("m-lines").replaceChildren(...(v.lines.length ? [el("div", { className: "inv-row inv-th", ariaHidden: "true" }, cells({ ...v.head, text: v.head.description }, (x) => x))] : []),
    ...v.lines.map((l) => el("div", { className: "inv-row line" }, cells(l))));
  text("m-hoursat", me.hide ? "" : v.hoursAt);
  $("m-totals").replaceChildren(...v.totals.map(([k, x]) => el("tr", {}, el("td", { textContent: k }), el("td", { textContent: cash(x) }))));
  $("m-total").hidden = false;
  $("m-total").replaceChildren(el("span", { className: "k", textContent: v.total[0] }), el("span", { className: "v", textContent: cash(v.total[1]) }));
  $("m-notes").hidden = !v.notes;
  if (v.notes) { text("m-notes-l", v.notes.label); text("m-notes-t", v.notes.text); }
}

$("m-make").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  showErr($("m-err")); say($("m-status")); $("m-send").hidden = true;
  const make = [...document.querySelectorAll("#m-make [name=doc]:checked")].map((b) => b.value);
  if (!make.length) return showErr($("m-err"), "Choose at least one document.");
  $("m-go").disabled = true;
  try {
    const made = { ...range(), make };
    const { files } = await call("POST", "/v1/documents", made);
    files.forEach(download);
    say($("m-status"), `Downloaded ${files.map((f) => f.name).join(", ")}`);
    offerSend(made);
  } catch (e) { showErr($("m-err"), e); }
  $("m-go").disabled = false;
});

// After making: the same documents emailed to you, once you say yes. Never to the client.
function offerSend(made) {
  const b = el("button", { type: "button", textContent: "Email to me" });
  b.addEventListener("click", async () => {
    if (!confirm(`Email the documents to ${me.email}?`)) return;
    showErr($("m-err")); say($("m-status"));
    b.disabled = true;
    try { const { document: d } = await call("POST", "/v1/documents", { ...made, send: "me" }); say($("m-status"), `Emailed to ${d.sent.to}`); } catch (e) { showErr($("m-err"), e); }
    b.disabled = false;
  });
  $("m-send").replaceChildren(b);
  $("m-send").hidden = false;
}
