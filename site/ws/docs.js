// Documents (Professional). History: what was made (GET /v1/documents), whether it was emailed to
// you, Reissue (an invoice) and Resend; each client's delivery schedule. Create: a client's dates, the entries to
// leave out, which documents, the invoice's PDF as Make will produce it (POST /v1/documents,
// preview: "files"), then Make (downloads them) and Email to me. Documents go to you only.
import { $, el, call, me, enc, iso, monthStart, monthEnd, clients, money, hrs, hrsOf, billMs, day, span, showErr, say, download, resendButton } from "/ws/core.js";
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
    el("td", { className: "nw c-num", dataset: { label: "Invoice" } }, d.markedBilled ? (d.reference ? `Billed · ${d.reference}` : "Billed") : d.number || "—", d.reissues ? el("small", { textContent: `Reissued ${day(iso(new Date(d.made)))}`, title: iso(new Date(d.made)) }) : null,
      // Unpaid time changed since it was made: it stays as made until reissued.
      d.pending ? el("small", { className: "pending", textContent: "Pending", title: "Unpaid time changed: reissue it" }) : null),
    el("td", { className: "n c-end", textContent: me.hide ? "••••" : d.total == null ? "—" : money(d.total, d.currency) }),
    el("td", { className: "nw", textContent: day(iso(new Date(d.made))), title: iso(new Date(d.made)), dataset: { label: "Made" } }), // your day, not UTC's
    // Who it went to and when; Resend only once it was emailed.
    el("td", { className: "c-sent" }, d.markedBilled ? null : d.sent ? [el("span", { className: "badge good", title: d.sent.at.slice(0, 10), textContent: `${d.scheduled ? "On schedule" : "Emailed"} ${day(d.sent.at)}` }), el("small", { textContent: `Emailed to ${d.sent.to}` })] : el("span", { className: "badge", textContent: "Not emailed" })),
    el("td", { className: "c-act c-push" }, d.markedBilled ? unmarkButton(d) : d.number ? reissueButton(d) : null, d.sent ? resendButton(d.client, d.from, d.to, (m) => { say($("d-status"), m); showHistory(); }, (e) => showErr($("d-err"), e)) : null))));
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

// Reissue: the invoice made again with today's details, its number and its work (POST
// /v1/documents/<id>/reissue), downloaded once you say yes; the history lists it as reissued.
// Never emailed.
function reissueButton(d) {
  const b = el("button", { type: "button", className: "btn-sm", textContent: "Reissue" });
  b.setAttribute("aria-label", `Reissue invoice ${d.number}, ${d.client}`);
  b.addEventListener("click", async () => {
    if (!confirm(`Reissue invoice ${d.number} for ${d.client} with your current details? It keeps its number and work, and downloads. Nothing is emailed.`)) return;
    showErr($("d-err")); say($("d-status"));
    b.disabled = true;
    try {
      const { document: made, files } = await call("POST", `/v1/documents/${enc(d.id)}/reissue`);
      files.forEach(download);
      await showHistory(made.id);
      say($("d-status"), `Reissued invoice ${made.number}: downloaded ${files.map((f) => f.name).join(", ")}`);
    } catch (e) { showErr($("d-err"), e); b.disabled = false; }
  });
  return b;
}

// Work billed without Workstub (Create's Billed): removed, it is unbilled again (DELETE
// /v1/documents/<id>).
function unmarkButton(d) {
  const b = el("button", { type: "button", className: "btn-sm", textContent: "Remove" });
  b.setAttribute("aria-label", `Remove billed, ${d.client}`);
  b.addEventListener("click", async () => {
    if (!confirm(`${d.client}, ${span(d.from, d.to)}: unbilled again?`)) return;
    showErr($("d-err")); say($("d-status"));
    b.disabled = true;
    try { await call("DELETE", `/v1/documents/${enc(d.id)}`); await showHistory(); } catch (e) { showErr($("d-err"), e); b.disabled = false; }
  });
  return b;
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

// A period that isn't over yet: one line beside the dates. It doesn't stop anything.
function later(to) {
  const ends = !!to && to > iso(new Date());
  $("m-later").hidden = !ends;
  $("m-later").textContent = ends ? `Ends ${day(to)}, after today` : "";
}

async function loadMake() {
  showErr($("m-err")); say($("m-status")); $("m-send").hidden = true;
  const r = range();
  later(r.to);
  $("m-sub").textContent = r.client;
  if (!r.client || !r.from || !r.to) { $("m-rows").replaceChildren(); asked++; leftOut(null); $("m-pages").hidden = true; $("m-pdf").hidden = true; return; }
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
        el("td", { className: "c-wide", textContent: e.description + (none ? (e.billable ? (billMs(e) > 0 ? " (not on documents)" : " (0 h, not on documents)") : " (not billed, not on documents)") : "") }), el("td", { className: "n c-end", textContent: hrsOf(e.hours, billMs(e)) }));
    }));
    $("m-none").hidden = entries.length > 0;
    $("m-none-work").onclick = () => setWork({ client: r.client, from: r.from, to: r.to });
    await preview();
  } catch (e) { showErr($("m-err"), e); }
}

// The invoice as Make will produce it: its PDF (POST /v1/documents, preview: "files"; with
// Professional the same file less its proof, else marked PREVIEW), each page drawn on a canvas by
// pdf.js (site/vendor, loaded on first use), the page's width. PDF downloads that file. Nothing is
// saved or numbered.
const PDFJS = "/vendor/pdfjs-6.5.438";
let pdfjs = null, shown = null, asked = 0;
async function preview() {
  showErr($("m-err"));
  const n = ++asked;
  let p = null, f = null;
  try {
    // The lines first; the file only when there is something to invoice (work, or a fixed fee owed).
    p = await call("POST", "/v1/documents", { ...range(), preview: true });
    if (p.entries.length || p.subtotal > 0) f = await call("POST", "/v1/documents", { ...range(), make: ["invoice"], preview: "files" });
  } catch (e) { showErr($("m-err"), e); }
  if (n !== asked) return; // a newer preview is on its way
  leftOut(p);
  shown = f?.files[0] || null;
  $("m-pdf").hidden = !shown;
  if (!shown) { $("m-pages").hidden = true; $("m-pages").replaceChildren(); return; }
  try { await draw(Uint8Array.from(atob(shown.data), (c) => c.charCodeAt(0)), n); } catch (e) { if (n === asked) showErr($("m-err"), e); }
}
async function draw(data, n) {
  if (!pdfjs) { pdfjs = await import(`${PDFJS}/pdf.min.mjs`); pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`; }
  const task = pdfjs.getDocument({ data, standardFontDataUrl: `${PDFJS}/standard_fonts/`, isEvalSupported: false }), file = await task.promise;
  const box = $("m-pages");
  box.hidden = false; // measured before drawing
  const width = Math.max(box.clientWidth, 320), canvases = [];
  for (let i = 1; i <= file.numPages; i++) {
    const page = await file.getPage(i), size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (width / size.width) * Math.min(window.devicePixelRatio || 1, 2) });
    const canvas = el("canvas", { width: Math.round(viewport.width), height: Math.round(viewport.height) });
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Invoice preview, page ${i} of ${file.numPages}`);
    await page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport }).promise;
    canvases.push(canvas);
  }
  task.destroy();
  if (n !== asked) return;
  box.classList.toggle("hide", !!me.hide); // amounts hidden (Settings): the figures can't be read
  box.replaceChildren(...canvases);
}
$("m-pdf").addEventListener("click", () => { if (shown) download(shown); });
// Work on another invoice is left out (lib/api.mjs: documents): unticked, and counted in one line.
function leftOut(p) {
  const n = p?.alreadyInvoiced || 0;
  $("m-left").textContent = n ? `${n} ${n === 1 ? "session" : "sessions"} already invoiced, left out` : "";
  $("m-left").hidden = !n;
  // A check before billing (lib/invoiced.mjs: undescribedLines): days whose work says nothing yet.
  const none = p?.undescribed || [], days = [...new Set(none.map((k) => k.split("|")[1]))].sort();
  $("m-nodesc").textContent = none.length ? `${none.length} ${none.length === 1 ? "line has" : "lines have"} no description yet (${days.map((d) => day(d)).join(", ")})` : "";
  $("m-nodesc").hidden = !none.length;
  if (p) { const kept = new Set(p.entries); for (const [key, box] of boxes) if (!excluded.has(key) && !kept.has(key)) { box.checked = false; box.disabled = true; } }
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

// Billed: the work chosen (and a fixed fee's days) billed without Workstub, no file, no email
// (POST /v1/documents/billed); reference: your own invoice number, if any.
$("m-billed").addEventListener("click", async () => {
  showErr($("m-err")); say($("m-status")); $("m-send").hidden = true;
  const r = range();
  const reference = prompt(`${r.client}, ${span(r.from, r.to)}: billed. Invoice number (optional)`);
  if (reference === null) return;
  $("m-billed").disabled = true;
  try {
    const { document: d } = await call("POST", "/v1/documents/billed", { ...r, ...(reference.trim() ? { reference: reference.trim() } : {}) });
    location.hash = `#documents/${enc(d.id)}`;
  } catch (e) { showErr($("m-err"), e); }
  $("m-billed").disabled = false;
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
