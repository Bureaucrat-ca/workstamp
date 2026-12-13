// What an account without Professional is told when it asks for documents: not a bare refusal,
// but what its own work comes to, and the link to upgrade.
//   "Alderbrook · December 2026 — 23.5 billable hours · $2,350.00 ready to invoice. Your
//    paperwork is ready: upgrade to Professional (US$19/month, cancel anytime) to make the
//    invoice, timesheet and work report from 14 recorded sessions. Your records stay yours. → <link>"
// summary: the API's (lib/api.mjs: documents): client, from, to, hours, subtotal, currency,
// lines, make.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
const lastDay = (d) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();

export function rangeName(from, to) {
  const [y1, m1, d1] = [from.slice(0, 4), Number(from.slice(5, 7)), Number(from.slice(8, 10))];
  const [y2, m2, d2] = [to.slice(0, 4), Number(to.slice(5, 7)), Number(to.slice(8, 10))];
  if (y1 === y2 && m1 === m2 && d1 === 1 && d2 === lastDay(to)) return `${MONTHS[m1 - 1]} ${y1}`;
  if (from === to) return `${SHORT[m1 - 1]} ${d1}, ${y1}`;
  return `${SHORT[m1 - 1]} ${d1}${y1 === y2 ? "" : `, ${y1}`} to ${SHORT[m2 - 1]} ${d2}, ${y2}`;
}

const NAMES = { invoice: "invoice", timesheet: "timesheet", report: "work report" };
const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export function offer({ client, from, to, hours, subtotal, currency, lines = [], make = ["timesheet", "report", "invoice"] }, link) {
  const h = `${Number(hours.toFixed(2))} billable hour${hours === 1 ? "" : "s"}`;
  let money = "";
  if (subtotal != null) { try { money = ` · ${new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(subtotal)}`; } catch { money = ` · ${subtotal.toFixed(2)} ${currency}`; } }
  const sessions = new Set(lines.filter((e) => e.kind !== "manual").map((e) => e.session)).size;
  const docs = list(["invoice", "timesheet", "report"].filter((d) => make.includes(d)).map((d) => NAMES[d]));
  const from_ = sessions ? ` from ${sessions} recorded session${sessions === 1 ? "" : "s"}` : "";
  return `${client} · ${rangeName(from, to)} — ${h}${money} ready to invoice. Your paperwork is ready: upgrade to Professional (US$19/month, cancel anytime) to make the ${docs}${from_}. Your records stay yours. → ${link}`;
}
