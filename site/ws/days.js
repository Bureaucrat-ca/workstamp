// A day's work from the entries the API shows (lib/book.mjs: view), in this browser's time zone:
// for the Work log's calendar and Analytics' time of day. Pure (no imports, no page), so
// tests/days.test.mjs runs it in node.
//
// Times come only from what was recorded: an entry's active stretches (sent since 0.6.18). Work
// added by hand, and older entries, have hours but no times: they are never given made-up ones.
// Recorded time counts overlapping sessions once; billed hours are the entries' own.
const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parts = (date) => date.split("-").map(Number);

// A local calendar day, start and end in ms: 23 or 25 hours when the clocks change.
export const dayBounds = (date) => { const [y, m, d] = parts(date); return [new Date(y, m - 1, d).getTime(), new Date(y, m - 1, d + 1).getTime()]; };

// The month ("YYYY-MM") as whole weeks of dates, Monday first.
export function monthWeeks(month) {
  const [y, m] = parts(month), first = new Date(y, m - 1, 1), last = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7, rows = Math.ceil((lead + last) / 7), weeks = [];
  for (let w = 0; w < rows; w++) weeks.push(Array.from({ length: 7 }, (_, i) => isoOf(new Date(y, m - 1, 1 - lead + w * 7 + i))));
  return weeks;
}

// An entry's recorded stretches, [startMs, endMs], inside its day. None when there are no times.
export function stretches(e) {
  if (e.kind === "manual" || !Array.isArray(e.active)) return [];
  const [a, b] = dayBounds(e.date);
  return e.active.map(([s, t]) => [Math.max(a, Date.parse(s)), Math.min(b, Date.parse(t))]).filter(([s, t]) => t > s);
}

// Stretches merged where they overlap or touch, in order.
export function union(list) {
  const out = [];
  for (const [s, t] of [...list].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], t); else out.push([s, t]);
  }
  return out;
}

const r2 = (n) => Math.round(n * 100) / 100;
const billed = (e) => (e.billable && e.hours > 0 ? e.hours : 0);

// One day: billed hours, recorded hours, when (merged stretches, first start, last end, in ms)
// and how many entries have no times (work added by hand, older entries).
export function daySummary(date, entries) {
  const mine = entries.filter((e) => e.date === date);
  const timed = mine.map((e) => [e, stretches(e)]);
  const spans = union(timed.flatMap(([, s]) => s));
  const untimed = timed.filter(([, s]) => !s.length).map(([e]) => e);
  const known = spans.reduce((a, [s, t]) => a + (t - s), 0) / 36e5;
  const unknown = untimed.filter((e) => e.kind !== "manual").reduce((a, e) => a + (e.recorded || 0), 0);
  return {
    billed: r2(mine.reduce((a, e) => a + billed(e), 0)), recorded: r2(known + unknown),
    spans, first: spans[0]?.[0] ?? null, last: spans.at(-1)?.[1] ?? null, untimed: untimed.length,
  };
}

// Recorded hours in each hour of the day (0 to 23, local), every day's overlaps counted once.
export function byHour(entries) {
  const out = Array(24).fill(0);
  for (const date of new Set(entries.map((e) => e.date))) {
    for (const [s, t] of union(entries.filter((e) => e.date === date).flatMap(stretches))) {
      for (let at = s; at < t;) {
        const d = new Date(at), next = Math.min(t, new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime());
        out[d.getHours()] += (next - at) / 36e5;
        at = next;
      }
    }
  }
  return out.map(r2);
}

// The shortest stretch of the day (1 to 6 hours, across midnight too) holding at least 60% of the
// recorded time: { from, to (hours, to may wrap), share }, or null when the work is spread out.
export function busiest(hours) {
  const total = hours.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  for (let w = 1; w <= 6; w++) {
    let best = null;
    for (let from = 0; from < 24; from++) {
      let sum = 0;
      for (let i = 0; i < w; i++) sum += hours[(from + i) % 24];
      if (!best || sum > best.sum) best = { from, sum };
    }
    if (best.sum / total >= 0.6) return { from: best.from, to: (best.from + w) % 24 || 24, share: best.sum / total };
  }
  return null;
}
