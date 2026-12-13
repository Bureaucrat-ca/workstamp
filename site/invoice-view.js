// One invoice renderer and checker, shared by the CLI (which writes invoice files) and the
// browser (workstamp.dev/v/<id>). Plain JavaScript with Web Crypto only: no Node, no DOM.
//
// An invoice payload:
//   { v: 1, number, issued, due, currency, from: { name, email }, to: { name }, period,
//     lines: [{ date, session, hours, amount, text, detail }], total,
//     sessions: [[recordId, chainHead], ...], root, receipt }
// root is sha256 over the sorted "recordId:chainHead" list (same as lib/sessions.mjs rootOf).
// receipt, when present, is a token signed by Workstamp: { kind: "stamp", root, doc, n, t },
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
// root, and (if stamped) Workstamp signed that root at a given time.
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

export function render(inv, result) {
  const lines = inv.lines.map((l) => `
      <tr><td><div class="w">${esc(l.text)}</div>${l.detail ? `<div class="d">${esc(l.detail)}</div>` : ""}<div class="s">${esc(day(l.date))} · ${esc(l.session)}</div></td>
      <td class="n">${esc(l.hours)}</td><td class="n">${l.amount == null ? "" : esc(money(l.amount, inv.currency))}</td></tr>`).join("");
  const seal = result
    ? result.problems.length
      ? `<div class="seal bad"><b>Could not verify.</b> ${result.problems.map(esc).join(" ")}</div>`
      : `<div class="seal ok"><b>Records verified.</b> ${inv.sessions.length} recorded sessions back this invoice${result.stamped ? `, and Workstamp stamped it on ${esc(day(result.stamped.slice(0, 10)))}; neither has changed since` : ""}. This doesn't show the work was correct or that all work was recorded.</div>`
    : `<div class="seal">Backed by ${inv.sessions.length} recorded sessions · record <code>${esc(inv.root.slice(0, 12))}</code></div>`;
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
.invoice{max-width:760px;margin:0 auto;background:#fff;color:#1b1f1c;border-radius:18px;padding:clamp(22px,5vw,48px);font:15px/1.55 Inter,system-ui,sans-serif;box-shadow:0 30px 60px -30px rgba(20,40,30,.35)}
.invoice header{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;margin-bottom:30px}
.invoice .from{font:900 22px 'Schibsted Grotesk',Inter,sans-serif;letter-spacing:-.03em}
.invoice .m,.invoice .meta,.invoice .s,.invoice .d{color:#5f665f;font-size:13.5px;font-weight:400;letter-spacing:0;font-family:Inter,system-ui,sans-serif}
.invoice .meta{text-align:right}
.invoice h1{font:800 30px 'Schibsted Grotesk',Inter,sans-serif;letter-spacing:-.03em;margin:0 0 2px}
.invoice table{width:100%;border-collapse:collapse;margin-top:22px}
.invoice th{text-align:left;font-weight:500;font-size:12.5px;color:#5f665f;padding:6px 0}
.invoice td{padding:13px 0;border-top:1px solid #ecebe6;vertical-align:top}
.invoice .n{text-align:right;white-space:nowrap;padding-left:14px;font-variant-numeric:tabular-nums}
.invoice .s{font-size:12px;margin-top:3px}
.invoice .total{display:flex;justify-content:space-between;align-items:baseline;border-top:2px solid #1b1f1c;padding-top:16px;margin-top:2px}
.invoice .total b{font:900 30px 'Schibsted Grotesk',Inter,sans-serif;letter-spacing:-.03em}
.invoice .seal{margin-top:26px;font-size:13.5px;color:#5f665f;border-radius:12px;padding:12px 14px;background:#f4f3ef}
.invoice .seal.ok{background:#e5f3ec;color:#0a5c3e}.invoice .seal.bad{background:#fbe9e7;color:#8a1c12}
.invoice code{font:12.5px ui-monospace,monospace}
@media print{.invoice{box-shadow:none;border-radius:0;padding:0}}`;
