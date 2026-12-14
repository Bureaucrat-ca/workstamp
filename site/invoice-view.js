// The invoice renderer and checker used by the CLI (which writes invoice files).
// Plain JavaScript with Web Crypto only: no Node, no DOM.
//
// An invoice payload:
//   { v: 1, number, issued, due, currency, from: { name, email }, to: { name }, period,
//     fee?: [{ text, from, to, days, of, monthly, amount }] (a fixed fee, by month),
//     lines: [{ date, session, hours, amount, text, detail }], total,
//     sessions: [[recordId, chainHead], ...], root, receipt }
// root is sha256 over the sorted "recordId:chainHead" list (same as lib/sessions.mjs rootOf).
// receipt, when present, is a token signed by Workstub: { kind: "stamp", root, doc, n, t },
// where doc is docHash(invoice): the receipt then covers amounts and wording, not only sessions.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n, cur) => new Intl.NumberFormat("en-CA", { style: "currency", currency: cur || "CAD", currencyDisplay: "narrowSymbol" }).format(n);
const day = (iso) => new Date(iso + (iso.length === 10 ? "T12:00:00Z" : "")).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
// The invoice's own hash: everything but the receipt, so amounts and wording are covered too.
export const docHash = (inv) => sha256(canonical({ ...inv, receipt: undefined }));

export async function rootOf(sessions) {
  const leaves = sessions.map(([id, head]) => `${id}:${head}`).sort();
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(leaves))));
}

// What a client can check without the freelancer's records: the session list hashes to the
// root, and (if stamped) Workstub signed that root at a given time.
export async function check(inv, publicKey) {
  const out = { rootMatches: false, stamped: null, problems: [] };
  if (!Array.isArray(inv.sessions) || !inv.root) { out.problems.push("This invoice carries no activity record."); return out; }
  out.rootMatches = (await rootOf(inv.sessions)) === inv.root;
  if (!out.rootMatches) out.problems.push("The session list doesn't match the record's root: it was changed after the invoice was made.");
  if (inv.receipt) {
    try {
      const [body, sig] = inv.receipt.split(".");
      const key = await crypto.subtle.importKey("raw", b64u(publicKey), { name: "Ed25519" }, false, ["verify"]);
      const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, b64u(sig), new TextEncoder().encode(body));
      const p = JSON.parse(new TextDecoder().decode(b64u(body)));
      if (!ok || p.kind !== "stamp" || p.root !== inv.root) out.problems.push("The timestamp doesn't belong to this record.");
      else if (p.doc && p.doc !== (await docHash(inv))) out.problems.push("The invoice was changed after it was stamped.");
      else out.stamped = p.t;
    } catch {
      out.problems.push("The timestamp couldn't be checked.");
    }
  }
  return out;
}

// The green ink impression shown on a verified, stamped invoice: the date and record it vouches for.
function impression(inv, stamped) {
  const d = new Date(stamped);
  const mon = d.toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }).toUpperCase();
  const n = inv.sessions.length;
  return `<svg class="stamp" viewBox="0 0 220 220" aria-hidden="true"><defs><filter id="ws-ink" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="4" result="w"/><feDisplacementMap in="SourceGraphic" in2="w" scale="2.2" xChannelSelector="R" yChannelSelector="G" result="d"/><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="1" seed="11" result="g"/><feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2.2 0 0 0 1.95" result="m"/><feComposite in="d" in2="m" operator="in"/></filter><path id="ws-ring" d="M110,110 m-80,0 a80,80 0 1,1 160,0 a80,80 0 1,1 -160,0"/></defs><g filter="url(#ws-ink)" fill="#0c6b4c" stroke="#0c6b4c" opacity=".92"><circle cx="110" cy="110" r="101" fill="none" stroke-width="5"/><circle cx="110" cy="110" r="93" fill="none" stroke-width="1.4"/><circle cx="110" cy="110" r="64" fill="none" stroke-width="1.4"/><text font-family="IBM Plex Mono, monospace" font-weight="600" font-size="14.5" letter-spacing="4.6" stroke="none"><textPath href="#ws-ring">WORKSTUB · VERIFIED · ${n} SESSION${n === 1 ? "" : "S"} ·</textPath></text><text x="110" y="100" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-weight="600" font-size="12" letter-spacing="3" stroke="none">${esc(mon)}</text><text x="110" y="132" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-size="34" stroke="none">${d.getUTCFullYear()}</text><text x="110" y="152" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="10.5" letter-spacing="2" stroke="none">${esc(inv.root.slice(0, 6))}</text></g></svg>`;
}

export function render(inv, result) {
  // A fixed fee's lines (lib/book.mjs: feeLines) first: the fee carries the amount, the work its hours.
  const fee = (inv.fee || []).map((l) => `
      <tr><td><div class="w">${esc(l.text)}</div><div class="s">${esc(day(l.from))} to ${esc(day(l.to))} · ${esc(l.days)}/${esc(l.of)}</div></td>
      <td class="n"></td><td class="n">${esc(money(l.amount, inv.currency))}</td></tr>`).join("");
  const lines = fee + inv.lines.map((l) => `
      <tr><td><div class="w">${esc(l.text)}</div>${l.detail ? `<div class="d">${esc(l.detail)}</div>` : ""}<div class="s">${esc(day(l.date))} · ${esc(l.session)}</div></td>
      <td class="n">${esc(l.hours)}</td><td class="n">${l.amount == null ? "" : esc(money(l.amount, inv.currency))}</td></tr>`).join("");
  const seal = result
    ? result.problems.length
      ? `<div class="seal bad"><b>Could not verify.</b> ${result.problems.map(esc).join(" ")}</div>`
      : `${result.stamped ? impression(inv, result.stamped) : ""}<div class="seal ok"><b>Records verified.</b> ${inv.sessions.length} recorded session${inv.sessions.length === 1 ? "" : "s"} back${inv.sessions.length === 1 ? "s" : ""} this invoice${result.stamped ? `, and Workstub stamped it on ${esc(day(result.stamped.slice(0, 10)))}; neither has changed since` : ""}. This doesn't show the work was correct or that all work was recorded.</div>`
    : `<div class="seal">Backed by ${inv.sessions.length} recorded session${inv.sessions.length === 1 ? "" : "s"} · record <code>${esc(inv.root.slice(0, 12))}</code></div>`;
  return `<article class="invoice">
  <header><div class="from">${esc(inv.from?.name || "")}${inv.from?.email ? `<div class="m">${esc(inv.from.email)}</div>` : ""}</div>
  <div class="meta">Invoice ${esc(inv.number)}<br>Issued ${esc(day(inv.issued))}${inv.due ? `<br>Due ${esc(day(inv.due))}` : ""}</div></header>
  <h1>${esc(inv.to?.name || "")}</h1>
  <div class="m">${esc(inv.period || "")}</div>
  <table><thead><tr><th>Work</th><th class="n">Hours</th><th class="n">Amount</th></tr></thead><tbody>${lines}</tbody></table>
  <div class="total"><span>Total due (${esc(inv.currency || "CAD")})</span><b>${inv.total == null ? "" : esc(money(inv.total, inv.currency))}</b></div>
  ${seal}
</article>`;
}

export const STYLE = `
.invoice{position:relative;overflow:hidden;max-width:820px;margin:0 auto;background:#fff;color:#161616;padding:clamp(22px,5vw,52px);font:15px/1.55 'IBM Plex Sans',system-ui,sans-serif;border:1px solid #dddcd5}
.invoice header{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;margin-bottom:34px}
.invoice .from{font:500 24px/1.2 Newsreader,Georgia,serif}
.invoice .m,.invoice .meta,.invoice .s{color:#6a6a64;font:12.5px/1.6 'IBM Plex Mono',monospace}
.invoice .d{color:#4a4a45;font-size:14px}
.invoice .meta{text-align:right}
.invoice h1{font:400 clamp(30px,5vw,40px)/1.1 Newsreader,Georgia,serif;letter-spacing:-.01em;margin:0 0 4px}
.invoice table{width:100%;border-collapse:collapse;margin-top:26px}
.invoice th{text-align:left;font:500 11px/1.4 'IBM Plex Mono',monospace;letter-spacing:.14em;text-transform:uppercase;color:#6a6a64;padding:0 0 8px;border-bottom:1px solid #161616}
.invoice td{padding:13px 0;border-bottom:1px solid #dddcd5;vertical-align:top}
.invoice .n{text-align:right;white-space:nowrap;padding-left:14px;font-variant-numeric:tabular-nums}
.invoice .s{font-size:11.5px;margin-top:3px}
.invoice .total{display:flex;justify-content:space-between;align-items:baseline;border-top:1.5px solid #161616;padding-top:16px;margin-top:-1px}
.invoice .total span{font:500 11px 'IBM Plex Mono',monospace;letter-spacing:.14em;text-transform:uppercase}
.invoice .total b{font:400 clamp(34px,6vw,46px)/1 Newsreader,Georgia,serif;letter-spacing:-.02em}
.invoice .seal{margin-top:30px;font-size:14px;color:#4a4a45;padding:14px 0 0 16px;border-left:3px solid #dddcd5}
.invoice .seal.ok{border-color:#0c6b4c;color:#0c4d37}.invoice .seal.bad{border-color:#a3261b;color:#8a1c12}
.invoice code{font:12.5px 'IBM Plex Mono',monospace}

.invoice .stamp{position:absolute;width:clamp(120px,22vw,170px);right:calc(50% - 150px);top:28px;transform:rotate(-11deg);mix-blend-mode:multiply;pointer-events:none}
@media print{.invoice{border:0;padding:0}}`;
