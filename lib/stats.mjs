// The numbers about work: one module for the delivery email
// (lib/paperwork.mjs: summaryMail) and the app's analytics (GET /v1/analytics), so what each
// shows always agrees. Pure: rows in, numbers out.
//
//   hours     billed hours (billable work; your changes applied; work added by hand counts)
//   manual    the part of hours added by hand: billable, but never recorded evidence
//   recorded  hours the recorder saw (recorded work only, billed or not)
//   money     what the billed hours come to, as the invoice adds it (lib/book.mjs: totals): each
//             line rounded to the cent, taxes on the subtotal. null without a rate.
// Amounts are never added across currencies: every total is per currency.
import { feeOf, isFixed, rateOf, totals } from "./book.mjs";
import { cents, localDate } from "./deliver.mjs";
import { cycleOf } from "./earnings.mjs";

const r2 = (n) => Math.round(n * 100) / 100;
// A projection to the cycle's end ("at this pace") needs this many days worked in the cycle so
// far; with fewer, one long day (or one day of work added by hand) would be multiplied across the
// whole cycle, so no projection is given.
export const MIN_DAYS_FOR_PROJECTION = 5;
const sum = (list, f) => r2(list.reduce((a, x) => a + f(x), 0));
const DAY = 864e5;
const dayMs = (d) => Date.parse(`${d}T12:00:00Z`);
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
// Every day from one to the other, both included.
export const daysFrom = (from, to) => { const out = []; for (let t = dayMs(from); t <= dayMs(to) && out.length < 800; t += DAY) out.push(isoDay(t)); return out; };
const weekday = (d) => (new Date(dayMs(d)).getUTCDay() + 6) % 7; // Monday 0

// A row: one entry, from what the API shows (lib/book.mjs: view) or what documents read
// (lib/paperwork.mjs: docEntry, recorded in ms, billable in hours or 0).
//   { date, recorded (h), billed (h, 0 when not billable), manual (added by hand), session
//     (recorded work) or null, client }
export function rowOf(e) {
  const manual = e.kind === "manual";
  if (typeof e.billable === "number") return { date: e.date, recorded: manual ? 0 : (e.recorded || 0) / 36e5, billed: e.billable, manual, session: manual ? null : e.session, client: e.client };
  return { date: e.date, recorded: manual ? 0 : e.recorded ?? 0, billed: e.billable && e.hours > 0 ? e.hours : 0, manual, session: manual ? null : e.session, client: e.client };
}

// rows (rowOf); from, to: the days to chart (default: the first and last worked); rate, taxes.
export function stats(rows, { from, to, rate = null, taxes = [] } = {}) {
  const dates = rows.map((r) => r.date).sort();
  from ??= dates[0]; to ??= dates.at(-1);
  const hours = sum(rows, (r) => r.billed), recorded = sum(rows, (r) => r.recorded);
  const manual = sum(rows, (r) => (r.manual ? r.billed : 0));
  const perDay = new Map();
  for (const r of rows) { const d = perDay.get(r.date) || { hours: 0, recorded: 0 }; d.hours += r.billed; d.recorded += r.recorded; perDay.set(r.date, d); }
  const byDay = from ? daysFrom(from, to).map((date) => ({ date, hours: r2(perDay.get(date)?.hours || 0), recorded: r2(perDay.get(date)?.recorded || 0) })) : [];
  const worked = [...perDay].filter(([, d]) => d.hours > 0 || d.recorded > 0).sort(([a], [b]) => a.localeCompare(b));
  const top = worked.reduce((best, [date, d]) => (!best || r2(d.hours) > best.hours ? { date, hours: r2(d.hours) } : best), null);
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const r of rows) byWeekday[weekday(r.date)] += r.billed;
  const billedLines = rows.filter((r) => r.billed > 0).map((r) => ({ hours: r.billed }));
  return {
    from: from ?? null, to: to ?? null, hours, manual, recorded, entries: rows.length,
    sessions: new Set(rows.filter((r) => r.session).map((r) => r.session)).size,
    daysWorked: worked.length, avgPerDay: worked.length ? r2(hours / worked.length) : 0,
    longest: top && top.hours > 0 ? top : null,
    byDay, byWeekday: byWeekday.map(r2),
    money: rate ? totals(billedLines, rate, taxes) : null,
  };
}

// The app's analytics (GET /v1/analytics): this billing cycle per client, and the range's work by
// month, client and weekday. Billable hours, the part of them added by hand, and recorded hours
// are kept apart; there is no ratio between them (work added by hand has no recorded time), and a
// projection only from MIN_DAYS_FOR_PROJECTION days worked. entries: what the API shows (views with client), for the range and
// for every client's current cycle; only client work counts. client: only this one. hide: no amounts.
export function analytics({ entries, clients = {}, settings = {}, from, to, now = new Date(), client, hide = false }) {
  const today = localDate(now);
  const names = Object.keys(clients).filter((n) => !client || n === client).sort((a, b) => a.localeCompare(b));
  const currencyOf = (n) => clients[n]?.currency || settings.currency || "CAD";
  const mine = (n) => entries.filter((e) => e.client === n).map(rowOf);
  // What a client's work in some days comes to: its hours at its rate, or a fixed fee's share of
  // those days (lib/book.mjs: feeOf) up to today: earned, not yet to come.
  const money = (n, rows, a, b) => {
    if (hide) return null;
    if (isFixed(clients[n])) { const end = b < today ? b : today; return a <= end ? feeOf(clients[n], a, end) : 0; }
    return stats(rows, { rate: rateOf(clients[n]) }).money?.subtotal ?? null;
  };

  const cycle = names.map((n) => {
    const c = cycleOf(clients[n], now);
    const rows = mine(n).filter((r) => r.date >= c.from && r.date <= today);
    const s = stats(rows, { from: c.from, to: today < c.to ? today : c.to, rate: rateOf(clients[n]) });
    const elapsed = daysFrom(c.from, today < c.to ? today : c.to).length, length = daysFrom(c.from, c.to).length;
    const fixed = isFixed(clients[n]);
    const amount = hide ? null : fixed ? money(n, rows, c.from, c.to) : s.money?.subtotal ?? null;
    const project = s.daysWorked >= MIN_DAYS_FOR_PROJECTION && elapsed > 0;
    // A fixed fee's projection is no guess: the cycle's whole fee.
    return { client: n, currency: currencyOf(n), kind: c.kind, from: c.from, to: c.to, hours: s.hours, manual: s.manual, recorded: s.recorded, amount,
      projected: amount == null ? null : fixed ? feeOf(clients[n], c.from, c.to) : !project ? null : cents((amount / elapsed) * length), projectedHours: project ? r2((s.hours / elapsed) * length) : null,
      avgPerDay: s.avgPerDay, daysWorked: s.daysWorked, byDay: s.byDay.map(({ date, hours }) => ({ date, hours })) };
  });

  const inRange = (n) => mine(n).filter((r) => r.date >= from && r.date <= to);
  const perClient = names.map((n) => {
    const rows = inRange(n), s = stats(rows), amount = money(n, rows, from, to);
    return { client: n, currency: currencyOf(n), hours: s.hours, manual: s.manual, recorded: s.recorded, amount };
  });
  const currencies = [...new Set(names.map(currencyOf))].sort().map((currency) => {
    const list = perClient.filter((c) => c.currency === currency);
    return { currency, hours: sum(list, (c) => c.hours), manual: sum(list, (c) => c.manual), recorded: sum(list, (c) => c.recorded), amount: hide ? null : sum(list, (c) => c.amount ?? 0) };
  });
  const months = [...new Set(daysFrom(from, to).map((d) => d.slice(0, 7)))].map((month) => {
    const amounts = {}, byClient = {};
    let hours = 0, recorded = 0, manual = 0;
    for (const n of names) {
      const rows = inRange(n).filter((r) => r.date.startsWith(month));
      const s = stats(rows);
      hours += s.hours; recorded += s.recorded; manual += s.manual;
      const days = daysFrom(from, to).filter((d) => d.startsWith(month));
      const a = money(n, rows, days[0], days.at(-1));
      if (a != null && (rows.length || (isFixed(clients[n]) && a > 0))) { amounts[currencyOf(n)] = cents((amounts[currencyOf(n)] || 0) + a); if (a > 0) byClient[n] = cents(a); }
    }
    // byClient: each client's amount that month (in its own currency), for bars split by client.
    return { month, hours: r2(hours), manual: r2(manual), recorded: r2(recorded), amounts: hide ? null : amounts, byClient: hide ? null : byClient };
  });
  const all = stats(names.flatMap(inRange), { from, to });
  return {
    from, to, today, hidden: !!hide, cycle, currencies, months, clients: perClient,
    hours: all.hours, manual: all.manual, recorded: all.recorded, daysWorked: all.daysWorked, avgPerDay: all.avgPerDay, byWeekday: all.byWeekday,
  };
}
