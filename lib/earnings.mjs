// Earnings: what today's and this billing cycle's work comes to, per client and per currency.
// Pure: entries (lib/book.mjs: view, with your changes), clients, settings and the documents made
// in; numbers out. Computed on every read, so it follows new work and every edit.
//
//   recorded  hours the recorder saw (recorded work only; billable or not)
//   billable  hours to bill (your changes applied; work added by hand counts)
//   unbilled  billable work in the cycle that is on no invoice yet: hours, and hours × rate
//   invoiced  invoices made for work in the cycle: how many, and their amount before taxes
// The cycle is the client's invoice period (week, 2 weeks or month; the calendar month when
// invoices are off). Clients without a rate have hours and no amounts (null). Amounts are
// never added across currencies: totals are one per currency.
import { lineAmount, localDate, periodEnd, periodStart } from "./deliver.mjs";
import { scheduleOf } from "./paperwork.mjs";

const r2 = (n) => Math.round(n * 100) / 100;
const sum = (list, f) => r2(list.reduce((a, x) => a + f(x), 0));

// The client's billing cycle containing `now`: { kind, from, to } (days, to inclusive).
export function cycleOf(c, now = new Date()) {
  const s = scheduleOf(c).invoice;
  const kind = s === "off" ? "month" : s;
  const start = periodStart(kind, now, c.opened);
  return { kind, from: localDate(start), to: localDate(periodEnd(kind, start).getTime() - 1) };
}

export function earnings({ entries, clients = {}, settings = {}, documents = [], now = new Date(), hide = false }) {
  const today = localDate(now);
  const out = [];
  for (const [name, c] of Object.entries(clients).sort(([a], [b]) => a.localeCompare(b))) {
    const rate = c.rate || null;
    const currency = c.currency || settings.currency || "CAD";
    const cycle = cycleOf(c, now);
    const mine = entries.filter((e) => e.client === name && e.date >= cycle.from && e.date <= today);
    const day = entries.filter((e) => e.client === name && e.date === today);
    const billed = (list) => list.filter((e) => e.billable && e.hours > 0);
    const money = (list) => (rate && !hide ? sum(billed(list), (e) => lineAmount(e.hours, rate)) : null);
    // Invoices for work in this cycle; one made again keeps its number and counts once.
    const invoices = [...new Map(documents.filter((d) => d.client === name && d.number && d.to >= cycle.from).map((d) => [d.number, d])).values()];
    const onInvoice = new Set(invoices.flatMap((d) => d.entries || []));
    const covered = (e) => onInvoice.has(e.key) || invoices.some((d) => !d.entries && e.date >= d.from && e.date <= d.to);
    const open = billed(mine).filter((e) => !covered(e));
    out.push({
      client: name, currency, rate: hide ? null : rate,
      today: { recorded: sum(day, (e) => e.recorded || 0), billable: sum(billed(day), (e) => e.hours), amount: money(day) },
      cycle: {
        ...cycle, recorded: sum(mine, (e) => e.recorded || 0), billable: sum(billed(mine), (e) => e.hours),
        unbilled: { hours: sum(open, (e) => e.hours), amount: money(open) },
        invoiced: { count: invoices.length, amount: rate && !hide ? sum(invoices, (d) => d.subtotal ?? d.total ?? 0) : null },
      },
    });
  }
  const totals = [...new Set(out.map((c) => c.currency))].sort().map((currency) => {
    const list = out.filter((c) => c.currency === currency);
    const amount = (f) => (hide ? null : sum(list, (c) => f(c) ?? 0));
    return {
      currency,
      today: { recorded: sum(list, (c) => c.today.recorded), billable: sum(list, (c) => c.today.billable), amount: amount((c) => c.today.amount) },
      cycle: { recorded: sum(list, (c) => c.cycle.recorded), billable: sum(list, (c) => c.cycle.billable), unbilled: amount((c) => c.cycle.unbilled.amount), invoiced: amount((c) => c.cycle.invoiced.amount) },
    };
  });
  return { today, hidden: !!hide, clients: out, totals, unassigned: { today: sum(entries.filter((e) => e.client === null && e.date === today), (e) => e.recorded || 0) } };
}

// --- Text, for the CLI and the status line ----------------------------------------------------
export const HIDDEN = "••••";
export const moneyText = (n, currency, locale = "en-CA") => {
  if (n == null) return HIDDEN;
  try { return new Intl.NumberFormat(locale, { style: "currency", currency }).format(n); } catch { return `${n.toFixed(2)} ${currency}`; }
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const short = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
// "December", "Week of Dec 7", "Dec 7 to Dec 20"; short: "Dec", "Wk Dec 7", "Dec 7–20".
export function cycleName({ kind, from, to }, { brief = false } = {}) {
  if (kind === "month") return brief ? MONTHS[Number(from.slice(5, 7)) - 1] : FULL[Number(from.slice(5, 7)) - 1];
  if (kind === "week") return brief ? `Wk ${short(from)}` : `Week of ${short(from)}`;
  return brief ? `${short(from)}–${from.slice(5, 7) === to.slice(5, 7) ? Number(to.slice(8, 10)) : short(to)}` : `${short(from)} to ${short(to)}`;
}
