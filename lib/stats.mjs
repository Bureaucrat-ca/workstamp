// The numbers about work: one module for the work report (lib/documents.mjs), the delivery email
// (lib/paperwork.mjs: summaryMail) and the app's analytics (GET /v1/analytics), so what each
// shows always agrees. Pure: rows in, numbers out.
//
//   hours     billed hours (billable work; your changes applied; work added by hand counts)
//   recorded  hours the recorder saw (recorded work only, billed or not)
//   money     what the billed hours come to, as the invoice adds it (lib/book.mjs: totals): each
//             line rounded to the cent, taxes on the subtotal. null without a rate.
// Amounts are never added across currencies: every total is per currency.
import { totals } from "./book.mjs";
import { cents, localDate } from "./deliver.mjs";
import { cycleOf } from "./earnings.mjs";

const r2 = (n) => Math.round(n * 100) / 100;
const sum = (list, f) => r2(list.reduce((a, x) => a + f(x), 0));
const DAY = 864e5;
const dayMs = (d) => Date.parse(`${d}T12:00:00Z`);
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
// Every day from one to the other, both included.
export const daysFrom = (from, to) => { const out = []; for (let t = dayMs(from); t <= dayMs(to) && out.length < 800; t += DAY) out.push(isoDay(t)); return out; };
const weekday = (d) => (new Date(dayMs(d)).getUTCDay() + 6) % 7; // Monday 0

// A row: one entry, from what the API shows (lib/book.mjs: view) or what documents read
// (lib/paperwork.mjs: docEntry, recorded in ms, billable in hours or 0).
//   { date, recorded (h), billed (h, 0 when not billable), session (recorded work) or null, client }
export function rowOf(e) {
  const manual = e.kind === "manual";
  if (typeof e.billable === "number") return { date: e.date, recorded: manual ? 0 : (e.recorded || 0) / 36e5, billed: e.billable, session: manual ? null : e.session, client: e.client };
  return { date: e.date, recorded: e.recorded ?? 0, billed: e.billable && e.hours > 0 ? e.hours : 0, session: manual ? null : e.session, client: e.client };
}

// rows (rowOf); from, to: the days to chart (default: the first and last worked); rate, taxes.
export function stats(rows, { from, to, rate = null, taxes = [] } = {}) {
  const dates = rows.map((r) => r.date).sort();
  from ??= dates[0]; to ??= dates.at(-1);
  const hours = sum(rows, (r) => r.billed), recorded = sum(rows, (r) => r.recorded);
  const perDay = new Map();
  for (const r of rows) { const d = perDay.get(r.date) || { hours: 0, recorded: 0 }; d.hours += r.billed; d.recorded += r.recorded; perDay.set(r.date, d); }
  const byDay = from ? daysFrom(from, to).map((date) => ({ date, hours: r2(perDay.get(date)?.hours || 0), recorded: r2(perDay.get(date)?.recorded || 0) })) : [];
  const worked = [...perDay].filter(([, d]) => d.hours > 0 || d.recorded > 0).sort(([a], [b]) => a.localeCompare(b));
  const top = worked.reduce((best, [date, d]) => (!best || r2(d.hours) > best.hours ? { date, hours: r2(d.hours) } : best), null);
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const r of rows) byWeekday[weekday(r.date)] += r.billed;
  const billedLines = rows.filter((r) => r.billed > 0).map((r) => ({ hours: r.billed }));
  return {
    from: from ?? null, to: to ?? null, hours, recorded, entries: rows.length,
    sessions: new Set(rows.filter((r) => r.session).map((r) => r.session)).size,
    daysWorked: worked.length, avgPerDay: worked.length ? r2(hours / worked.length) : 0,
    longest: top && top.hours > 0 ? top : null,
    byDay, byWeekday: byWeekday.map(r2),
    billedShare: recorded > 0 ? Math.round((hours / recorded) * 1000) / 1000 : null,
    money: rate ? totals(billedLines, rate, taxes) : null,
  };
}

// The app's analytics (GET /v1/analytics): this billing cycle per client, and the range's work by
// month, client and weekday. entries: what the API shows (views with client), for the range and
// for every client's current cycle; only client work counts. client: only this one. hide: no amounts.
export function analytics({ entries, clients = {}, settings = {}, from, to, now = new Date(), client, hide = false }) {
  const today = localDate(now);
  const names = Object.keys(clients).filter((n) => !client || n === client).sort((a, b) => a.localeCompare(b));
  const currencyOf = (n) => clients[n]?.currency || settings.currency || "CAD";
  const mine = (n) => entries.filter((e) => e.client === n).map(rowOf);
  const money = (n, rows) => (hide ? null : stats(rows, { rate: clients[n]?.rate || null }).money?.subtotal ?? null);

  const cycle = names.map((n) => {
    const c = cycleOf(clients[n], now);
    const rows = mine(n).filter((r) => r.date >= c.from && r.date <= today);
    const s = stats(rows, { from: c.from, to: today < c.to ? today : c.to, rate: clients[n].rate || null });
    const elapsed = daysFrom(c.from, today < c.to ? today : c.to).length, length = daysFrom(c.from, c.to).length;
    const amount = hide ? null : s.money?.subtotal ?? null;
    return { client: n, currency: currencyOf(n), kind: c.kind, from: c.from, to: c.to, hours: s.hours, recorded: s.recorded, amount,
      projected: amount == null ? null : cents((amount / elapsed) * length), projectedHours: r2((s.hours / elapsed) * length),
      avgPerDay: s.avgPerDay, daysWorked: s.daysWorked, byDay: s.byDay.map(({ date, hours }) => ({ date, hours })) };
  });

  const inRange = (n) => mine(n).filter((r) => r.date >= from && r.date <= to);
  const perClient = names.map((n) => {
    const rows = inRange(n), s = stats(rows), amount = money(n, rows);
    return { client: n, currency: currencyOf(n), hours: s.hours, recorded: s.recorded, amount, effectiveRate: amount != null && s.recorded > 0 ? r2(amount / s.recorded) : null };
  });
  const currencies = [...new Set(names.map(currencyOf))].sort().map((currency) => {
    const list = perClient.filter((c) => c.currency === currency);
    return { currency, hours: sum(list, (c) => c.hours), recorded: sum(list, (c) => c.recorded), amount: hide ? null : sum(list, (c) => c.amount ?? 0) };
  });
  const months = [...new Set(daysFrom(from, to).map((d) => d.slice(0, 7)))].map((month) => {
    const amounts = {};
    let hours = 0, recorded = 0;
    for (const n of names) {
      const rows = inRange(n).filter((r) => r.date.startsWith(month));
      const s = stats(rows);
      hours += s.hours; recorded += s.recorded;
      const a = money(n, rows);
      if (a != null && rows.length) amounts[currencyOf(n)] = cents((amounts[currencyOf(n)] || 0) + a);
    }
    return { month, hours: r2(hours), recorded: r2(recorded), amounts: hide ? null : amounts };
  });
  const all = stats(names.flatMap(inRange), { from, to });
  return {
    from, to, today, hidden: !!hide, cycle, currencies, months, clients: perClient,
    hours: all.hours, recorded: all.recorded, billedShare: all.billedShare, daysWorked: all.daysWorked, avgPerDay: all.avgPerDay, byWeekday: all.byWeekday,
  };
}
