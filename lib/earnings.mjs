// Earnings: what today's and this billing cycle's work comes to, per client and per currency.
// Pure: entries (lib/book.mjs: view, with your changes), clients, settings and the documents made
// in; numbers out. Computed on every read, so it follows new work and every edit.
//
//   recorded  hours the recorder saw (recorded work only; billable or not)
//   billable  hours to bill (your changes applied; work added by hand counts)
//   manual    the part of billable that was added by hand: never recorded evidence
//   unbilled  billable work in the cycle that is on no invoice yet: hours, and hours × rate
//   invoiced  invoices made for work in the cycle: how many, and their amount before taxes
// The cycle is the client's billing cycle (week, 2 weeks or month; the calendar month when
// it is off). Clients without a rate have hours and no amounts (null). A fixed-fee client
// (billing "fixed", lib/book.mjs: feeLines) earns its fee by the day: today's amount is one day's
// fee, unbilled is the fee for the cycle's days so far that no invoice covers (its dates), and its
// hours are counted as anyone's. Amounts are
// never added across currencies: totals are one per currency.
//
// period: "current" (the cycle containing now, up to today) or "previous" (the whole cycle
// before it, per client). status per client: "ready" (billable work on no invoice yet),
// "invoiced" (all of it is on invoices) or "none" (no billable work). days: every day the
// cycles cover (up to today), with its billable hours from recorded work and added by hand.
import { lineAmount, localDate, periodEnd, periodStart } from "./deliver.mjs";
import { cycleKind, feeOf, isFixed, rateOf } from "./book.mjs";
import { invoiceOf, invoicesIn } from "./invoiced.mjs";

const r2 = (n) => Math.round(n * 100) / 100;
const sum = (list, f) => r2(list.reduce((a, x) => a + f(x), 0));

// The client's billing cycle containing `now`: { kind, from, to } (days, to inclusive).
export function cycleOf(c, now = new Date()) {
  const s = cycleKind(c);
  const kind = s === "off" ? "month" : s;
  const start = periodStart(kind, now, c.opened);
  return { kind, from: localDate(start), to: localDate(periodEnd(kind, start).getTime() - 1) };
}

// The cycle before the one containing `now`.
export function previousCycleOf(c, now = new Date()) {
  const { from } = cycleOf(c, now);
  const d = new Date(`${from}T12:00:00`); d.setDate(d.getDate() - 1);
  return cycleOf(c, d);
}
const dayAfter = (d) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + 1); return localDate(x); };
const dayBefore = (d) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() - 1); return localDate(x); };

export function earnings({ entries, clients = {}, settings = {}, documents = [], now = new Date(), hide = false, period = "current" }) {
  const today = localDate(now);
  const out = [];
  const isManual = (e) => e.kind === "manual";
  for (const [name, c] of Object.entries(clients).sort(([a], [b]) => a.localeCompare(b))) {
    const rate = rateOf(c), fixed = isFixed(c);
    const currency = c.currency || settings.currency || "CAD";
    const cycle = period === "previous" ? previousCycleOf(c, now) : cycleOf(c, now);
    const last = cycle.to < today ? cycle.to : today;
    const mine = entries.filter((e) => e.client === name && e.date >= cycle.from && e.date <= last);
    const day = entries.filter((e) => e.client === name && e.date === today);
    const billed = (list) => list.filter((e) => e.billable && e.hours > 0);
    const money = (list) => (rate && !hide ? sum(billed(list), (e) => lineAmount(e.hours, rate)) : null);
    // Invoices for work in this cycle; one made again keeps its number and counts once.
    const invoices = invoicesIn(documents.filter((d) => d.client === name && d.to >= cycle.from));
    const covered = invoiceOf(invoices);
    const open = billed(mine).filter((e) => !covered(e));
    const billable = sum(billed(mine), (e) => e.hours);
    // A fixed fee: the cycle's days so far on no invoice of this client's, by runs of days.
    const accrued = () => {
      const on = invoicesIn(documents.filter((d) => d.client === name)), runs = [];
      for (let d = cycle.from; d <= last; d = dayAfter(d)) {
        if (on.some((x) => x.from <= d && d <= x.to)) continue;
        if (runs.length && runs.at(-1)[1] === dayBefore(d)) runs.at(-1)[1] = d; else runs.push([d, d]);
      }
      return sum(runs, ([a, b]) => feeOf(c, a, b));
    };
    out.push({
      client: name, currency, rate: hide ? null : rate, billing: fixed ? "fixed" : "hour",
      status: open.length ? "ready" : billable > 0 ? "invoiced" : "none",
      today: { recorded: sum(day, (e) => e.recorded || 0), billable: sum(billed(day), (e) => e.hours), amount: fixed ? (hide ? null : feeOf(c, today, today)) : money(day) },
      cycle: {
        ...cycle, recorded: sum(mine, (e) => e.recorded || 0), billable, manual: sum(billed(mine).filter(isManual), (e) => e.hours),
        unbilled: { hours: sum(open, (e) => e.hours), amount: fixed ? (hide ? null : accrued()) : money(open) },
        invoiced: { count: invoices.length, amount: (rate || fixed) && !hide ? sum(invoices, (d) => d.subtotal ?? d.total ?? 0) : null },
      },
    });
  }
  const totals = totalsOf(out, hide);
  // Every day the cycles cover, up to today: billable hours by where they came from.
  const first = out.map((c) => c.cycle.from).sort()[0];
  const end = out.map((c) => (c.cycle.to < today ? c.cycle.to : today)).sort().at(-1);
  const days = [];
  for (let d = first; first && d <= end && days.length < 800; d = dayAfter(d)) days.push({ date: d, recorded: 0, manual: 0 });
  const at = new Map(days.map((d) => [d.date, d]));
  for (const c of out) for (const e of entries) {
    if (e.client !== c.client || e.date < c.cycle.from || e.date > c.cycle.to || !(e.billable && e.hours > 0)) continue;
    const d = at.get(e.date);
    if (d) d[isManual(e) ? "manual" : "recorded"] = r2(d[isManual(e) ? "manual" : "recorded"] + e.hours);
  }
  return { today, period, hidden: !!hide, clients: out, totals, days, unassigned: { today: sum(entries.filter((e) => e.client === null && e.date === today), (e) => e.recorded || 0), sessions: new Set(entries.filter((e) => e.client === null).map((e) => e.session || e.key)).size } };
}

// One total per currency, from the clients' rows.
function totalsOf(out, hide) {
  return [...new Set(out.map((c) => c.currency))].sort().map((currency) => {
    const list = out.filter((c) => c.currency === currency);
    const amount = (f) => (hide ? null : sum(list, (c) => f(c) ?? 0));
    return {
      currency,
      today: { recorded: sum(list, (c) => c.today.recorded), billable: sum(list, (c) => c.today.billable), amount: amount((c) => c.today.amount) },
      cycle: { recorded: sum(list, (c) => c.cycle.recorded), billable: sum(list, (c) => c.cycle.billable), manual: sum(list, (c) => c.cycle.manual), unbilled: amount((c) => c.cycle.unbilled.amount), invoiced: amount((c) => c.cycle.invoiced.amount) },
    };
  });
}

// Earnings for some clients only (names: a Set), totals counted again from them: a computer's
// status line shows only its own clients (lib/scope.mjs). The days, summed over every client, go.
export function onlyClients(e, names) {
  const { days, ...rest } = e;
  const clients = (e.clients || []).filter((c) => names.has(c.client));
  return { ...rest, clients, totals: totalsOf(clients, e.hidden) };
}
