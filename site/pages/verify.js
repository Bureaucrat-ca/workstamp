// verify.html's script (a file of its own: the site's Content-Security-Policy allows no inline scripts).
import { checkSeal } from "/seal.js";
// Workstub's public key (as in seal.js), here in the page so a local server (server/dev.mjs) can
// put in its own and its documents check out too.
// By key id (seal.js PROOF_KEYS): add new keys, keep old ones.
const KEY = { p1: "FeWte-X2w9Q9SQHHR9vE0P6PyTs2HScGTG4oEd-dKJ0" };
// States: idle, reading, valid, changed, no proof, not a PDF or XLSX, and this browser can't check.
const result = document.getElementById("result"), drop = document.getElementById("drop");
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const day = (d) => new Date(d.slice(0, 10) + "T12:00:00Z").toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const when = (iso) => new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const ICONS = { valid: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>', bad: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>', none: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>', busy: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>' };
function verdict(kind, title, detail) {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("class", "i"); icon.setAttribute("viewBox", "0 0 24 24"); icon.setAttribute("aria-hidden", "true"); icon.innerHTML = ICONS[kind === "bad" ? "bad" : kind];
  return el("div", { className: `verdict ${kind}` }, icon, el("span", { textContent: title }), ...(detail ? [el("small", { textContent: detail })] : []));
}
const again = () => el("p", { className: "again" }, el("button", { type: "button", className: "btn-link", textContent: "Check another file", onclick: () => { result.replaceChildren(); document.getElementById("file").value = ""; document.getElementById("file").click(); } }));

function show(name, r) {
  result.replaceChildren();
  const p = r.proof;
  if (r.status === "none") return result.append(verdict("none", `${name}: no Workstub proof`, "It's a preview or a sample, or it was saved again by a program that removed the proof. Ask for the file as it was emailed."), again());
  const what = `${p.doc[0].toUpperCase() + p.doc.slice(1)}${p.number ? ` ${p.number}` : ""} for ${p.client}, ${day(p.period.first)} to ${day(p.period.last)}`;
  result.append(r.status === "valid"
    ? verdict("valid", `Made by Workstub on ${day(p.made)}, unchanged since`, what)
    : verdict("bad", "Changed after Workstub made it", `This file no longer matches what Workstub made. What Workstub made (${what}), which may also have been altered:`));
  const t = r.timestamp;
  if (r.status === "valid") result.append(el("p", { className: "stamp", textContent: t?.ok ? `Independently timestamped by ${t.authority}, ${when(t.time)}.${r.bound ? "" : " This document is from before Workstub's signature covered its timestamp: the timestamp shows the contents existed then, on its own."}` : `No independent timestamp${t ? `: ${t.problem}` : ""}.` }));
  const labelled = (label, td) => { td.dataset.label = label; return td; };
  const rows = p.lines.map((l) => el("tr", {}, el("td", { className: "nw", textContent: l.date }), el("td", { className: "nw", textContent: l.session }), labelled("Billed", el("td", { className: "n", textContent: l.hours.toFixed(2) })), labelled("Recorded", el("td", { className: "n", textContent: `${Math.floor(l.minutes / 60)}h ${String(l.minutes % 60).padStart(2, "0")}m` })), labelled("Received", el("td", { className: "nw full", textContent: l.received ? when(l.received) : "" }))));
  result.append(el("div", { className: "scroll" }, el("table", { id: "lines", className: "cardrows" }, el("thead", {}, el("tr", {}, ...["Date", "Session", "Billed hours", "Recorded", "Record received by Workstub"].map((t) => el("th", { textContent: t })))), el("tbody", {}, ...rows))), again());
}

async function open(f) {
  if (!f) return;
  if (!/\.(pdf|xlsx)$/i.test(f.name)) return result.replaceChildren(verdict("none", `${f.name}: not a PDF or XLSX`, "Workstub documents are timesheets (.xlsx), work reports and invoices (.pdf)."), again());
  result.replaceChildren(verdict("busy", `Checking ${f.name}…`));
  try { show(f.name, await checkSeal(new Uint8Array(await f.arrayBuffer()), KEY)); }
  catch { result.replaceChildren(verdict("bad", "This browser can't check signatures.", "Try a current Chrome, Firefox or Safari."), again()); }
  result.querySelector(".verdict")?.scrollIntoView({ block: "nearest" });
}
document.getElementById("file").addEventListener("change", (e) => open(e.target.files[0]));
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); open(e.dataTransfer.files[0]); });
