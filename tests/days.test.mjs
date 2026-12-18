// The app's day arithmetic (site/ws/days.js): a day's work from the entries the API shows, in
// the browser's time zone. Run in Toronto, where 2026-11-01 has 25 hours and 2026-03-08 has 23.
process.env.TZ = "America/Toronto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { monthWeeks, dayBounds, stretches, daySummary, byHour, busiest } from "../site/ws/days.js";

const at = (d, hm) => new Date(`${d}T${hm}:00`).toISOString(); // local time, as the API's ISO
const rec = (date, spans, more = {}) => ({ kind: "session", date, billable: true, hours: 0, recorded: 0, active: spans.map(([a, b]) => [at(date, a), at(date, b)]), ...more });

test("a month is whole weeks, Monday first", () => {
  const weeks = monthWeeks("2026-12");
  assert.equal(weeks.length, 5);
  assert.deepEqual(weeks[0], ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  assert.equal(weeks.at(-1).at(-1), "2027-01-03");
  assert.equal(monthWeeks("2026-02").length, 5, "February 2026 starts on a Sunday");
  assert.equal(monthWeeks("2027-02").length, 4, "February 2027 starts on a Monday");
});

test("a day is the local calendar day: 25 hours when the clocks go back, 23 when they go forward", () => {
  const h = (d) => { const [a, b] = dayBounds(d); return (b - a) / 36e5; };
  assert.equal(h("2026-12-13"), 24);
  assert.equal(h("2026-11-01"), 25);
  assert.equal(h("2026-03-08"), 23);
});

test("an entry's stretches stay inside its day; work added by hand and older entries have none", () => {
  const late = { kind: "session", date: "2026-12-12", active: [[at("2026-12-12", "21:59"), at("2026-12-13", "11:59")]] };
  const [[a, b]] = stretches(late);
  assert.equal(new Date(a).getHours(), 21);
  assert.equal(b, dayBounds("2026-12-13")[0], "cut at midnight");
  assert.deepEqual(stretches({ kind: "manual", date: "2026-12-12", hours: 2 }), []);
  assert.deepEqual(stretches({ kind: "session", date: "2026-12-12", recorded: 1 }), []);
});

test("a day's recorded time counts overlapping sessions once; billed hours are the entries' own", () => {
  const day = "2026-12-11";
  const s = daySummary(day, [
    rec(day, [["09:00", "10:00"]], { hours: 1, recorded: 1 }),
    rec(day, [["09:30", "11:00"]], { hours: 1.25, recorded: 1.5 }),
    { kind: "manual", date: day, billable: true, hours: 2 },
    rec(day, [["16:00", "17:00"]], { billable: false, hours: 1, recorded: 1 }),
  ]);
  assert.equal(s.recorded, 3, "09:00 to 11:00 and 16:00 to 17:00");
  assert.equal(s.billed, 4.25, "1 + 1.25 + 2; not billable is left out");
  assert.equal(new Date(s.first).getHours(), 9);
  assert.equal(new Date(s.last).getHours(), 17);
  assert.equal(s.spans.length, 2);
  assert.equal(s.untimed, 1, "the work added by hand");
});

test("an older entry without its stretches keeps its recorded time, with no times", () => {
  const s = daySummary("2026-12-10", [{ kind: "session", date: "2026-12-10", billable: true, hours: 1.5, recorded: 1.5, start: at("2026-12-10", "08:00"), end: at("2026-12-10", "10:00") }]);
  assert.equal(s.recorded, 1.5);
  assert.equal(s.first, null);
  assert.equal(s.untimed, 1);
});

test("a day without work", () => {
  assert.deepEqual(daySummary("2026-12-17", []), { billed: 0, recorded: 0, spans: [], first: null, last: null, untimed: 0 });
});

test("recorded time by hour of the day, overlaps once", () => {
  const h = byHour([rec("2026-12-10", [["21:30", "23:00"]]), rec("2026-12-10", [["22:00", "22:30"]]), { kind: "manual", date: "2026-12-10", hours: 3 }]);
  assert.equal(h.length, 24);
  assert.equal(h[21], 0.5);
  assert.equal(h[22], 1);
  assert.equal(h.reduce((a, b) => a + b, 0), 1.5);
});

test("the busiest hours: the shortest stretch of the day, up to 6 hours, with 60% of the work", () => {
  const evenings = Array(24).fill(0); evenings[21] = 3; evenings[22] = 3; evenings[9] = 1;
  assert.deepEqual(busiest(evenings), { from: 21, to: 23, share: 6 / 7 });
  const late = Array(24).fill(0); late[23] = 2; late[0] = 2; late[12] = 1;
  assert.deepEqual(busiest(late), { from: 23, to: 1, share: 0.8 }, "across midnight");
  assert.equal(busiest(Array(24).fill(1)), null, "spread over the day");
  assert.equal(busiest(Array(24).fill(0)), null);
});
