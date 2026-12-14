// Deliveries: which periods are due for each client, and what work falls in them.
//
// Billing cycles follow the calendar in the account's time zone: weeks start Monday, two-week
// cycles count from the week the client was added, months start on the 1st. Each client keeps
// its own "next" period (see deliveries), so a period is delivered once, the next one starts
// where it ended, and nothing falls between two.
//
// Work is counted per entry: one session on one day, from the session's own event times. A
// session that runs past midnight is split there: each day gets the active time it holds, so the
// days add up to the session, and a period boundary at midnight splits it the same way.
// Billable hours start as the recorded active time, rounded to the quarter hour, and can be
// changed per entry (an agent's running time isn't always time worth billing).
import { countsGap, placeOf, shortId } from "./sessions.mjs";

export const DOCS = ["timesheet", "report", "invoice"];

const DAY = 864e5;
export const quarter = (ms) => Math.round((ms / 3_600_000) * 4) / 4;
// A session that did nothing: no tool call and 0 h once rounded. It stays in this computer's record
// (the proof chain) but isn't work: never sent, listed or imported.
export const isEmpty = (s) => !s.tools && quarter(s.active || 0) === 0;
// Money to the cent. A line's amount is its hours × rate rounded once; every total is a sum of
// line amounts, so documents add up to what they show.
export const cents = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const lineAmount = (hours, rate) => cents(hours * rate);
const pad = (n) => String(n).padStart(2, "0");
export const localDate = (d) => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const midnight = (d) => { d = new Date(d); d.setHours(0, 0, 0, 0); return d; };
const monday = (d) => { d = midnight(d); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };

// The local midnight nearest to a time. A period's start is a midnight in the zone it was made in;
// read in another zone (the account's time zone changed) it is still that day.
const nearestMidnight = (d) => midnight(new Date(d).getTime() + DAY / 2);

// The period of this kind that contains `date`. `anchor` (the client's first Monday) sets which
// weeks start a two-week period.
export function periodStart(kind, date, anchor = date) {
  if (kind === "month") { const d = midnight(date); d.setDate(1); return d; }
  const m = monday(date);
  if (kind === "2weeks") {
    const weeks = Math.round((m - monday(anchor)) / (7 * DAY));
    if (((weeks % 2) + 2) % 2) m.setDate(m.getDate() - 7);
  }
  return m;
}

export function periodEnd(kind, start) {
  const d = new Date(start);
  if (kind === "month") d.setMonth(d.getMonth() + 1);
  else d.setDate(d.getDate() + (kind === "2weeks" ? 14 : 7));
  return midnight(d);
}

// A period's first and last day. Delivered periods keep them (first, last), so a document made
// again later covers the same days whatever the zone is then; others are read in the zone now.
export const daysOf = (p) => ({ first: p.first ?? localDate(p.from), last: p.last ?? localDate(Date.parse(p.until) - 1) });

// Scheduled delivery (Professional): one email to you per client and billing cycle, on the day
// after the cycle's last day less `before` days (sendDaysBefore, 0 to 14). Each delivery covers
// the work from where the last one stopped to its own day (whole days, up to the day before it),
// so sending early moves the cut, and nothing falls between two deliveries or into two.
// Every delivery due by `now`, oldest first: [{ from, until, first, last, cycle: { kind, from, to } }].
const minusDays = (d, n) => { d = new Date(d); d.setDate(d.getDate() - n); return midnight(d); };
export function deliveries(kind, next, now = new Date(), anchor = next, before = 0) {
  if (!kind || kind === "off" || !next) return [];
  const out = [];
  let from = nearestMidnight(next);
  for (let start = periodStart(kind, from, anchor); out.length < 60; ) {
    const end = periodEnd(kind, start), until = minusDays(end, before);
    if (until <= from) { start = end; continue; }
    if (until > now) break;
    out.push({ from: from.toISOString(), until: until.toISOString(), first: localDate(from), last: localDate(until - 1), cycle: { kind, from: localDate(start), to: localDate(end - 1) } });
    from = until;
    start = end;
  }
  return out;
}

// A range of days by name, in English: "December 2026", "Dec 3, 2026", "Dec 1 to Dec 14, 2026".
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = MONTH_NAMES.map((m) => m.slice(0, 3));
const lastDay = (d) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();

export function rangeName(from, to) {
  const [y1, m1, d1] = [from.slice(0, 4), Number(from.slice(5, 7)), Number(from.slice(8, 10))];
  const [y2, m2, d2] = [to.slice(0, 4), Number(to.slice(5, 7)), Number(to.slice(8, 10))];
  if (y1 === y2 && m1 === m2 && d1 === 1 && d2 === lastDay(to)) return `${MONTH_NAMES[m1 - 1]} ${y1}`;
  if (from === to) return `${SHORT[m1 - 1]} ${d1}, ${y1}`;
  return `${SHORT[m1 - 1]} ${d1}${y1 === y2 ? "" : `, ${y1}`} to ${SHORT[m2 - 1]} ${d2}, ${y2}`;
}

export const entryKey = (sessionId, date) => `${sessionId}|${date}`;

// An entry: one session's work on one day, with everything the documents need and nothing else
// (no folders, files or commands; place is a hash of the folder). It is what Workstub
// Professional keeps readable on the server; the session's full record goes there encrypted.
//   { key, session, short, agent, place, date, start, end, recorded (ms), files (count), head, summary, work,
//     imported (only when true: rebuilt from the agent's transcript by workstub import) }
export function dayEntries(s, summary = "") {
  if (isEmpty(s)) return [];
  const active = activeByDay(s.times, s.zones, s.kinds);
  const byDay = new Map();
  for (const [i, t] of s.times.entries()) {
    const day = dayOf(Date.parse(t), s.zones?.[i]);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ t });
  }
  const work = `${s.tools} tool call${s.tools === 1 ? "" : "s"} across ${s.files.length} file${s.files.length === 1 ? "" : "s"}`;
  return [...byDay].map(([date, events]) => ({
    key: entryKey(s.id, date), session: s.id, short: shortId(s), agent: s.agent, place: placeOf(s.cwd), date,
    start: events[0].t, end: events.at(-1).t, recorded: active.get(date), files: s.files.length,
    head: s.chain.head, summary, work, ...(s.imported ? { imported: true } : {}),
  }));
}

// The day an event falls on: in the UTC offset the computer had when it was recorded (z, like
// -0500), so travelling later never moves it; events recorded before offsets were kept use the
// computer's zone now.
const OFFSET = /^([+-])(\d\d)(\d\d)$/;
const offsetMs = (z) => { const m = OFFSET.exec(z || ""); return m ? (m[1] === "-" ? -1 : 1) * (m[2] * 60 + +m[3]) * 60e3 : null; };
export const dayOf = (ms, z) => { const o = offsetMs(z); return o == null ? localDate(ms) : new Date(ms + o).toISOString().slice(0, 10); };
// The next midnight after a time, on the same clock as dayOf.
const nextMidnight = (ms, z) => {
  const o = offsetMs(z);
  if (o != null) return Math.floor((ms + o) / DAY) * DAY + DAY - o;
  const d = midnight(ms);
  d.setDate(d.getDate() + 1);
  return d.getTime();
};

// Active time per day (lib/sessions.mjs: activeMs): each gap that counts (countsGap) counts on the
// days it covers, split at midnight on the clock of the event that starts it, and only when the
// two events fall on different days. A session under a minute counts a minute, on its first day.
// zones: each time's recorded UTC offset, if any (see dayOf); kinds: each event's kind (prompt, tool…).
export function activeByDay(times, zones = [], kinds = []) {
  const ev = times.map((t, i) => ({ ms: Date.parse(t), z: zones[i], kind: kinds[i] })).sort((a, b) => a.ms - b.ms);
  const day = (e) => dayOf(e.ms, e.z);
  const out = new Map(ev.map((e) => [day(e), 0]));
  const add = (d, ms) => out.set(d, out.get(d) + ms);
  for (let i = 1; i < ev.length; i++) {
    const a = ev[i - 1], b = ev[i];
    if (!countsGap(b.ms - a.ms, a.kind, b.kind)) continue;
    if (day(a) === day(b)) { add(day(a), b.ms - a.ms); continue; }
    const cut = Math.min(Math.max(nextMidnight(a.ms, a.z), a.ms), b.ms);
    add(day(a), cut - a.ms);
    add(day(b), b.ms - cut);
  }
  const total = [...out.values()].reduce((x, y) => x + y, 0);
  if (ev.length && total < 60_000) add(day(ev[0]), 60_000 - total);
  return out;
}

// The entries of a period (whole days: periods start at midnight), with billable hours: recorded
// time to the quarter hour unless changed. adjustments: { "<session id>|<YYYY-MM-DD>": hours }.
export function inPeriod(list, from, until, adjustments = {}) {
  const first = localDate(Date.parse(from)), last = localDate(Date.parse(until) - 1);
  return list
    .filter((e) => e.date >= first && e.date <= last)
    .map((e) => ({ ...e, billable: e.key in adjustments ? adjustments[e.key] : quarter(e.recorded), adjusted: e.key in adjustments }))
    .sort((a, b) => a.start.localeCompare(b.start));
}

export const entries = (sessions, from, until, adjustments = {}, summaryOf = () => "") =>
  inPeriod(sessions.flatMap((s) => dayEntries(s, summaryOf(s))), from, until, adjustments);

export const firstLine = (t) => (t || "").split("\n")[0];
export const workText = (e) => firstLine(e.summary) || e.work;
export const sessionsOf = (list) => [...new Map(list.map((e) => [e.session, { id: e.session, chain: { head: e.head } }])).values()];

export const totals = (list, rate) => {
  const recorded = list.reduce((a, e) => a + e.recorded, 0);
  const billable = list.reduce((a, e) => a + e.billable, 0);
  return { recorded, billable, amount: rate ? cents(list.reduce((a, e) => a + lineAmount(e.billable, rate), 0)) : null };
};
