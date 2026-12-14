// The numbers (lib/stats.mjs): one module for the work report, the delivery email and the app's
// analytics, so they always agree.
process.env.TZ = "America/Toronto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_DAYS_FOR_PROJECTION, analytics, rowOf, stats } from "../lib/stats.mjs";
import { totals } from "../lib/book.mjs";

const rec = (key, client, date, recorded, hours, extra = {}) => ({ key, kind: "recorded", session: `s-${key}`, client, date, recorded, hours, billable: true, ...extra });
const man = (key, client, date, hours, extra = {}) => ({ key, kind: "manual", client, date, recorded: null, hours, billable: true, ...extra });

test("one client's work: hours, sessions, days worked, average, longest day, every day and weekday, billed vs recorded, money as the invoice adds it", () => {
  const list = [
    rec("a", "Acme", "2026-12-01", 2.1, 2), // Tuesday
    rec("b", "Acme", "2026-12-01", 0.9, 1),
    rec("c", "Acme", "2026-12-03", 3.4, 3.5), // Thursday
    rec("d", "Acme", "2026-12-04", 1, 1, { billable: false }), // Friday, not billed
    man("m", "Acme", "2026-12-07", 1.25), // Monday, a meeting
  ];
  const s = stats(list.map(rowOf), { from: "2026-12-01", to: "2026-12-07", rate: 85.5, taxes: [{ name: "GST", rate: 5 }] });
  assert.equal(s.hours, 7.75, "billed hours: 2 + 1 + 3.5 + 1.25; the unbilled day isn't");
  assert.equal(s.recorded, 7.4);
  assert.equal(s.sessions, 4, "recorded sessions; work added by hand isn't one");
  assert.equal(s.entries, 5);
  assert.equal(s.daysWorked, 4, "Dec 1, 3, 4 and 7: a day with only unbilled work was still worked");
  assert.equal(s.avgPerDay, 1.94, "billed hours per day worked, to the hundredth");
  assert.deepEqual(s.longest, { date: "2026-12-03", hours: 3.5 });
  assert.equal(s.byDay.length, 7, "every day of the period, worked or not");
  assert.deepEqual(s.byDay.map((d) => d.hours), [3, 0, 3.5, 0, 0, 0, 1.25]);
  assert.deepEqual(s.byWeekday, [1.25, 3, 0, 3.5, 0, 0, 0], "Monday first");
  assert.equal(s.manual, 1.25, "billed hours added by hand");
  assert.equal(s.billedShare, Math.round((6.5 / 7.4) * 1000) / 1000, "recorded work's billed hours over its recorded hours: work added by hand has no recorded time to compare with");
  // The money is the invoice's: each line rounded, taxes on the subtotal.
  const lines = list.filter((e) => e.billable && e.hours > 0);
  assert.deepEqual(s.money, totals(lines, 85.5, [{ name: "GST", rate: 5 }]));
  assert.equal(s.money.subtotal, 662.63);
});

test("no rate: hours only, money is null; no work: zeros, no longest day", () => {
  assert.equal(stats([rowOf(rec("a", "Acme", "2026-12-01", 1, 1))]).money, null);
  const none = stats([], { from: "2026-12-01", to: "2026-12-02" });
  assert.deepEqual([none.hours, none.daysWorked, none.avgPerDay, none.longest, none.byDay.length, none.billedShare], [0, 0, 0, null, 2, null]);
});

test("analytics: this cycle per client with a projection, and overall by month, client and weekday; currencies never summed", () => {
  const clients = { Acme: { rate: 100 }, Birch: { rate: 80, currency: "USD", cycle: "week" }, Cedar: {} };
  const entries = [
    rec("a1", "Acme", "2026-11-10", 4, 4),
    rec("a2", "Acme", "2026-12-02", 3.1, 3),
    rec("a3", "Acme", "2026-12-09", 2, 2),
    rec("b1", "Birch", "2026-12-07", 2, 2), // Monday of Birch's week
    rec("b2", "Birch", "2026-12-08", 1, 1.5),
    rec("c1", "Cedar", "2026-12-08", 2, 2),
    rec("u1", null, "2026-12-08", 5, 5), // unassigned: not client work yet
    rec("n1", false, "2026-12-08", 5, 5), // not client work
  ];
  const now = new Date("2026-12-10T15:00:00");
  const a = analytics({ entries, clients, settings: {}, from: "2026-11-01", to: "2026-12-10", now });
  const acme = a.cycle.find((c) => c.client === "Acme");
  assert.deepEqual([acme.from, acme.to, acme.hours, acme.amount, acme.daysWorked, acme.avgPerDay, acme.byDay.length], ["2026-12-01", "2026-12-31", 5, 500, 2, 2.5, 10], "Dec 1 to today");
  assert.deepEqual([acme.projected, acme.projectedHours], [null, null], "two days worked: too little to say where the cycle ends");
  const birch = a.cycle.find((c) => c.client === "Birch");
  assert.deepEqual([birch.from, birch.to, birch.currency, birch.hours, birch.amount], ["2026-12-07", "2026-12-13", "USD", 3.5, 280]);
  assert.equal(a.cycle.find((c) => c.client === "Cedar").amount, null);

  assert.deepEqual(a.currencies.map((c) => [c.currency, c.amount, c.hours]), [["CAD", 900, 11], ["USD", 280, 3.5]], "Cedar's hours count with CAD (the default currency); amounts per currency");
  assert.deepEqual(a.months.map((m) => [m.month, m.hours, m.amounts]), [["2026-11", 4, { CAD: 400 }], ["2026-12", 10.5, { CAD: 500, USD: 280 }]]);
  const byClient = Object.fromEntries(a.clients.map((c) => [c.client, c]));
  assert.equal(byClient.Acme.amount, 900);
  assert.ok(a.clients.every((c) => !("effectiveRate" in c)), "no earnings per recorded hour: work added by hand has none");
  assert.ok(!("billedShare" in a), "no billed share of recorded hours");
  assert.equal(a.hours, 14.5);
  assert.equal(a.recorded, 14.1);
  assert.equal(a.byWeekday[0], 2, "Mondays: Birch's 2 hours");
  assert.ok(!JSON.stringify(a).includes("u1"));

  const one = analytics({ entries, clients, settings: {}, from: "2026-11-01", to: "2026-12-10", now, client: "Birch" });
  assert.deepEqual([one.cycle.map((c) => c.client), one.clients.map((c) => c.client), one.hours], [["Birch"], ["Birch"], 3.5]);
  const hidden = analytics({ entries, clients, settings: {}, from: "2026-11-01", to: "2026-12-10", now, hide: true });
  assert.ok(hidden.hidden && hidden.cycle.every((c) => c.amount === null && c.projected === null) && hidden.currencies.every((c) => c.amount === null));
});

// Numbers that would mislead are not given: projections from too little work, percentages of
// recorded time that work added by hand inflates, anything not finite.
test("analytics: recorded, added by hand and billable apart; a projection only after five days worked", () => {
  const clients = { Acme: { rate: 100 }, Hand: { rate: 50 } };
  const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"];
  const entries = [...days.map((d, i) => rec(`a${i}`, "Acme", d, 2, 2)), man("h1", "Hand", "2026-12-02", 80), rec("h2", "Hand", "2026-12-03", 0.01, 0.25)];
  const now = new Date("2026-12-10T15:00:00");
  const a = analytics({ entries, clients, from: "2026-12-01", to: "2026-12-31", now });
  const acme = a.cycle.find((c) => c.client === "Acme"), hand = a.cycle.find((c) => c.client === "Hand");
  assert.equal(acme.daysWorked, 5);
  assert.equal(acme.projected, Math.round((1000 / 10) * 31 * 100) / 100, "five days worked: at this pace to the cycle's end");
  assert.equal(acme.projectedHours, Math.round((10 / 10) * 31 * 100) / 100);
  assert.deepEqual([hand.hours, hand.manual, hand.recorded, hand.projected], [80.25, 80, 0.01, null]);
  assert.deepEqual([a.hours, a.manual, a.recorded], [90.25, 80, 10.01]);
  const handClient = a.clients.find((c) => c.client === "Hand");
  assert.deepEqual([handClient.hours, handClient.manual, handClient.recorded], [80.25, 80, 0.01]);
  assert.deepEqual(a.currencies.map((c) => [c.currency, c.hours, c.manual]), [["CAD", 90.25, 80]]);
  assert.deepEqual(a.months.map((m) => [m.month, m.hours, m.manual]), [["2026-12", 90.25, 80]]);
  assert.equal(MIN_DAYS_FOR_PROJECTION, 5);
  assert.ok(!/NaN|Infinity/.test(JSON.stringify(a)));
  const empty = analytics({ entries: [], clients, from: "2026-12-01", to: "2026-12-31", now });
  assert.ok(!/NaN|Infinity/.test(JSON.stringify(empty)));
  assert.ok(empty.cycle.every((c) => c.projected === null && c.avgPerDay === 0));
});
