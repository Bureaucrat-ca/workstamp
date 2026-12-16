// Deliveries: which periods are due for each client, and what work falls in them.
//
// Billing cycles follow the calendar in the account's time zone: weeks start Monday, two-week
// cycles count from the week the client was added, months start on the 1st. Each client keeps
// its own "next" period (see deliveries), so a period is delivered once, the next one starts
// where it ended, and nothing falls between two.
//
// Work is counted per entry: one session (or one of its tasks) on one day, from the session's own event times. A
// session that runs past midnight is split there: each day gets the active time it holds, so the
// days add up to the session, and a period boundary at midnight splits it the same way.
// Billable hours start as the recorded active time (each client's day rounded to the quarter hour:
// lib/book.mjs: roundDays), and can be
// changed per entry (an agent's running time isn't always time worth billing).
import { countsGap, placeOf, shortId } from "./sessions.mjs";

// The documents Workstub makes. (Work reports were dropped: those made before still verify.)
export const DOCS = ["timesheet", "invoice"];
export const NO_REPORT = "There is no work report: Workstub makes two documents, the timesheet and the invoice.";

const DAY = 864e5;
export const quarter = (ms) => Math.round((ms / 3_600_000) * 4) / 4;
// A session nobody used (no prompt, no tool call: opened and closed) isn't work. It stays in this
// computer's record (the proof chain) but is never sent, listed, imported or described.
export const isEmpty = (s) => !s.prompts && !s.tools && !s.tasks?.length;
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

// An entry's key: "<session>|<date>" for a session's work with no task line (every session from
// before tasks, and the stretch before a session's first task), "<session>|<date>|<n>" for its
// n-th task. Edits, choices and invoices name entries by key, so old keys never change.
export const entryKey = (sessionId, date, task) => `${sessionId}|${date}${task ? `|${task}` : ""}`;
export const taskOf = (key) => Number(String(key).split("|")[2]) || 0;

// Which stretch each event is in (0: no task line; n: the n-th task) and each task's line.
// A task runs from the prompt of the turn it was named in (when no other task came since that
// prompt), else from its own event, to the next task or the session's end. Before the first task,
// a lead-in with no prompt or tool call (the session's start) is the first task's too. --update
// gives the current task a better line; with no task yet, it starts one.
export function taskStretches(s) {
  const n = s.times.length, of = new Array(n).fill(0), lines = new Map();
  const starts = [];
  let count = 0, prompt = -1, last = -1;
  for (const t of s.tasks || []) {
    for (let i = last + 1; i < t.at; i++) if (s.kinds[i] === "prompt") prompt = i;
    if (t.update && count) { lines.set(count, t.text); last = t.at; continue; }
    count++;
    lines.set(count, t.text);
    let from = prompt > last ? prompt : t.at;
    if (count === 1 && !s.kinds.slice(0, from).some((k) => k === "prompt" || k === "tool")) from = 0;
    starts.push([from, count]);
    last = t.at;
  }
  for (const [from, task] of starts) for (let i = from; i < n; i++) of[i] = task;
  return { of, lines };
}

// An entry: one session's work on one day, or one of its tasks on one day, with everything the
// documents need and nothing else (no folders, files or commands; place is a hash of the folder).
// It is what the account keeps readable; the session's full record goes there encrypted.
//   { key, session, short, agent, place, date, start, end, recorded (ms), files (count), head, summary, work,
//     imported (only when true: rebuilt from the agent's transcript by workstub import) }
// summary: a task's line, else the session's summary (summary: its description, or ""): the
// summary describes the session's work that no task line names.
export function dayEntries(s, summary = "") {
  if (isEmpty(s)) return [];
  const { of, lines } = taskStretches(s);
  const { ms: active, spans } = activeParts(s.times, s.zones, s.kinds, of);
  const describe = typeof summary === "function" ? summary : () => summary;
  const byDay = new Map();
  for (const [i, t] of s.times.entries()) {
    const k = entryKey(s.id, dayOf(Date.parse(t), s.zones?.[i]), of[i]);
    if (!byDay.has(k)) byDay.set(k, { date: dayOf(Date.parse(t), s.zones?.[i]), task: of[i], events: [] });
    byDay.get(k).events.push({ t });
  }
  const work = `${s.tools} tool call${s.tools === 1 ? "" : "s"} across ${s.files.length} file${s.files.length === 1 ? "" : "s"}`;
  // A day (or task) with no time recorded (under half a minute: 0.00 h) makes no entry.
  return [...byDay].filter(([key]) => Math.round((active.get(key.slice(s.id.length + 1)) ?? 0) / 36e3) > 0).map(([key, { date, task, events }]) => ({
    key, session: s.id, short: shortId(s), agent: s.agent, place: placeOf(s.cwd), date,
    start: events[0].t, end: events.at(-1).t, recorded: active.get(key.slice(s.id.length + 1)) ?? 0,
    active: (spans.get(key.slice(s.id.length + 1)) ?? []).map(([a, b]) => [new Date(a).toISOString(), new Date(b).toISOString()]), files: s.files.length,
    head: s.chain.head, summary: task ? lines.get(task) : describe(date), work, ...(s.imported ? { imported: true } : {}),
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
// stretches: each event's task (taskStretches), for time per task and day: a gap counts in the
// stretch of the event that starts it, and past midnight in the next event's. Keys are then
// "<date>|<task>" for tasks (the date alone for no task).
export const activeByDay = (...a) => activeParts(...a).ms;

// The same, with when: spans per key, the [from, to] (ms) stretches worked, joined where they meet.
export function activeParts(times, zones = [], kinds = [], stretches = []) {
  const ev = times.map((t, i) => ({ ms: Date.parse(t), z: zones[i], kind: kinds[i], task: stretches[i] || 0 })).sort((a, b) => a.ms - b.ms);
  const day = (e) => dayOf(e.ms, e.z) + (e.task ? `|${e.task}` : "");
  const ms = new Map(ev.map((e) => [day(e), 0]));
  const spans = new Map(ev.map((e) => [day(e), []]));
  const add = (d, from, to) => {
    ms.set(d, ms.get(d) + to - from);
    const list = spans.get(d), last = list.at(-1);
    if (last && last[1] === from) last[1] = to; else if (to > from) list.push([from, to]);
  };
  for (let i = 1; i < ev.length; i++) {
    const a = ev[i - 1], b = ev[i];
    if (!countsGap(b.ms - a.ms, a.kind, b.kind)) continue;
    if (dayOf(a.ms, a.z) === dayOf(b.ms, b.z)) { add(day(a), a.ms, b.ms); continue; }
    const cut = Math.min(Math.max(nextMidnight(a.ms, a.z), a.ms), b.ms);
    add(day(a), a.ms, cut);
    add(day(b), cut, b.ms);
  }
  const total = [...ms.values()].reduce((x, y) => x + y, 0);
  if (ev.length && total < 60_000) ms.set(day(ev[0]), ms.get(day(ev[0])) + 60_000 - total);
  return { ms, spans };
}

export const firstLine = (t) => (t || "").split("\n")[0];
export const workText = (e) => firstLine(e.summary) || e.work;
export const sessionsOf = (list) => [...new Map(list.map((e) => [e.session, { id: e.session, chain: { head: e.head } }])).values()];

export const totals = (list, rate) => {
  const recorded = list.reduce((a, e) => a + e.recorded, 0);
  const billable = list.reduce((a, e) => a + e.billable, 0);
  return { recorded, billable, amount: rate ? cents(list.reduce((a, e) => a + lineAmount(e.billable, rate), 0)) : null };
};
