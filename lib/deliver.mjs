// Deliveries: which periods are due for each client and document, and what work falls in them.
//
// Periods follow the calendar in the computer's time zone: weeks start Monday, two-week periods
// count from the week the client was added, months start on the 1st. Each document (timesheet,
// report, invoice) keeps its own schedule and its own "next" period, so a period is delivered
// once, the next one starts where it ended, and nothing falls between two.
//
// Work is counted per entry: one session on one day, from the session's own event times. A
// session that runs past the end of a period is split: the part after counts in the next one.
// Billable hours start as the recorded active time, rounded to the quarter hour, and can be
// changed per entry (an agent's running time isn't always time worth billing).
import { activeMs, placeOf, shortId } from "./sessions.mjs";

export const DOCS = ["timesheet", "report", "invoice"];
export const SCHEDULES = ["week", "2weeks", "month", "off"];
export const DEFAULT_SCHEDULE = { timesheet: "week", report: "month", invoice: "month" };

const DAY = 864e5;
export const quarter = (ms) => Math.round((ms / 3_600_000) * 4) / 4;
const pad = (n) => String(n).padStart(2, "0");
export const localDate = (d) => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const midnight = (d) => { d = new Date(d); d.setHours(0, 0, 0, 0); return d; };
const monday = (d) => { d = midnight(d); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };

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

// Every period from `next` that has ended by `now`, in order: [{ from, until }]. Each ends where
// the calendar period containing its start ends, so after a schedule change the first one is
// shorter and later ones line up again; nothing is skipped or repeated.
export function duePeriods(kind, next, now = new Date(), anchor = next) {
  if (!kind || kind === "off" || !next) return [];
  const out = [];
  for (let from = new Date(next); out.length < 60; ) {
    const until = periodEnd(kind, periodStart(kind, from, anchor));
    if (until > now) break;
    out.push({ from: from.toISOString(), until: until.toISOString() });
    from = until;
  }
  return out;
}

export const entryKey = (sessionId, date) => `${sessionId}|${date}`;

// An entry: one session's work on one day, with everything the documents need and nothing else
// (no folders, files or commands; place is a hash of the folder). It is what Workstamp
// Professional keeps readable on the server; the session's full record goes there encrypted.
//   { key, session, short, agent, place, date, start, end, recorded (ms), files (count), head, summary, work }
export function dayEntries(s, summary = "") {
  const byDay = new Map();
  for (const t of s.times) {
    const day = localDate(Date.parse(t));
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ t });
  }
  const work = `${s.tools} tool call${s.tools === 1 ? "" : "s"} across ${s.files.length} file${s.files.length === 1 ? "" : "s"}`;
  return [...byDay].map(([date, events]) => ({
    key: entryKey(s.id, date), session: s.id, short: shortId(s), agent: s.agent, place: placeOf(s.cwd), date,
    start: events[0].t, end: events.at(-1).t, recorded: activeMs(events), files: s.files.length,
    head: s.chain.head, summary, work,
  }));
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
  return { recorded, billable, amount: rate ? Math.round(billable * rate * 100) / 100 : null };
};
