// What an account without Professional is told when it asks for documents: not a bare refusal,
// but what its own work comes to, and the link to upgrade.
//   "Alderbrook · December 2026 — 23.5 billable hours · $2,350.00 ready to invoice. Your
//    paperwork is ready: upgrade to Professional (US$19/month, cancel anytime) to make the
//    invoice, timesheet and work report from 14 recorded sessions. Your records stay yours. → <link>"
// summary: the API's (lib/api.mjs: documents): client, from, to, hours, subtotal, currency,
// lines, make.
import { rangeName } from "../lib/deliver.mjs";

export { rangeName };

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
