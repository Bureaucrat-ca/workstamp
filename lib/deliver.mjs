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
import { relative, sep } from "node:path";
import { activeMs } from "./sessions.mjs";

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

// The work in [from, until): one entry per session per day, oldest first.
// sessions: loaded sessions (with .times); adjustments: { "<session id>|<YYYY-MM-DD>": hours }.
export function entries(sessions, from, until, adjustments = {}) {
  const lo = Date.parse(from), hi = Date.parse(until);
  const out = [];
  for (const s of sessions) {
    const byDay = new Map();
    for (const t of s.times) {
      const ms = Date.parse(t);
      if (ms < lo || ms >= hi) continue;
      const day = localDate(ms);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push({ t });
    }
    for (const [date, events] of byDay) {
      const recorded = activeMs(events);
      const key = entryKey(s.id, date);
      const billable = key in adjustments ? adjustments[key] : quarter(recorded);
      out.push({ key, s, date, start: events[0].t, end: events.at(-1).t, recorded, billable, adjusted: key in adjustments });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

export const totals = (list, rate) => {
  const recorded = list.reduce((a, e) => a + e.recorded, 0);
  const billable = list.reduce((a, e) => a + e.billable, 0);
  return { recorded, billable, amount: rate ? Math.round(billable * rate * 100) / 100 : null };
};

// The part of a project a file belongs to: its first two folders under the session's folder.
export function areaOf(file, cwd) {
  let rel = cwd && file.startsWith("/") ? relative(cwd, file) : file;
  if (rel.startsWith("..")) rel = file;
  const parts = rel.split(sep).filter(Boolean);
  return parts.length > 2 ? parts.slice(0, 2).join("/") : parts.length === 2 ? parts[0] : "(project root)";
}

export function areas(list) {
  const seen = new Set(), count = new Map();
  for (const { s } of list) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    for (const f of s.files) { const a = areaOf(f, s.cwd); count.set(a, (count.get(a) || 0) + 1); }
  }
  return [...count].sort((a, b) => b[1] - a[1]);
}
