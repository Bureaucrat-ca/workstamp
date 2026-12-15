// Earnings (lib/earnings.mjs): one pure function over entries, clients, settings and documents.
process.env.TZ = "America/Toronto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { earnings, cycleOf } from "../lib/earnings.mjs";

const rec = (key, client, date, recorded, hours, extra = {}) => ({ key, kind: "recorded", client, date, recorded, hours, billable: true, ...extra });
const man = (key, client, date, hours, extra = {}) => ({ key, kind: "manual", client, date, recorded: null, hours, billable: true, ...extra });
const now = new Date("2026-12-13T15:00:00");

test("a cycle follows the client's invoice schedule; no schedule (or off) is the calendar month", () => {
  assert.deepEqual(cycleOf({}, now), { kind: "month", from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(cycleOf({ schedule: { invoice: "off" } }, now), { kind: "month", from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(cycleOf({ schedule: { invoice: "week" } }, now), { kind: "week", from: "2026-12-07", to: "2026-12-13" });
  // Two-week periods count from the week the client was added.
  assert.deepEqual(cycleOf({ schedule: { invoice: "2weeks" }, opened: "2026-11-30T12:00:00" }, now), { kind: "2weeks", from: "2026-11-30", to: "2026-12-13" });
});

test("per client and currency: today and the cycle, recorded vs billable vs unbilled vs invoiced; never summing currencies", () => {
  const clients = {
    Alderbrook: { rate: 100 },
    Birch: { rate: 80, currency: "USD", schedule: { invoice: "week" } },
    Cedar: {}, // no rate: hours only
  };
  const entries = [
    rec("a1", "Alderbrook", "2026-12-02", 3.1, 3),
    rec("a2", "Alderbrook", "2026-12-05", 2.4, 2.5),
    rec("a3", "Alderbrook", "2026-12-13", 1.6, 1.5),
    rec("a4", "Alderbrook", "2026-12-13", 0.5, 0.5, { billable: false }),
    man("a5", "Alderbrook", "2026-12-13", 1),
    rec("b1", "Birch", "2026-12-06", 4, 4), // before Birch's week: not in its cycle
    rec("b2", "Birch", "2026-12-10", 2, 2),
    rec("b3", "Birch", "2026-12-13", 1, 1.25),
    rec("c1", "Cedar", "2026-12-13", 2, 2),
    rec("u1", null, "2026-12-13", 0.75, 0.75),
    rec("n1", false, "2026-12-13", 1, 1),
  ];
  // Alderbrook's Dec 1-5 is on an invoice already (made twice: the same number counts once).
  const inv = { client: "Alderbrook", from: "2026-12-01", to: "2026-12-05", number: "2026-001", entries: ["a1", "a2"], hours: 5.5, subtotal: 550, total: 621.5, currency: "CAD" };
  const documents = [inv, { ...inv, made: "later" }, { client: "Alderbrook", from: "2026-11-01", to: "2026-11-30", number: "2025-099", entries: [], subtotal: 999, currency: "CAD" }, { client: "Birch", from: "2026-12-07", to: "2026-12-13", number: null, entries: ["b2"] }];
  const r = earnings({ entries, clients, settings: { currency: "CAD" }, documents, now });

  assert.equal(r.today, "2026-12-13");
  const a = r.clients.find((c) => c.client === "Alderbrook");
  assert.deepEqual(a.today, { recorded: 2.1, billable: 2.5, amount: 250 });
  assert.deepEqual(a.cycle, { kind: "month", from: "2026-12-01", to: "2026-12-31", recorded: 7.6, billable: 8, manual: 1, unbilled: { hours: 2.5, amount: 250 }, invoiced: { count: 1, amount: 550 } });
  assert.equal(a.currency, "CAD");
  assert.equal(a.rate, 100);

  const b = r.clients.find((c) => c.client === "Birch");
  assert.equal(b.currency, "USD");
  assert.deepEqual(b.today, { recorded: 1, billable: 1.25, amount: 100 });
  // A timesheet only (no number) isn't an invoice: its work is still unbilled.
  assert.deepEqual(b.cycle, { kind: "week", from: "2026-12-07", to: "2026-12-13", recorded: 3, billable: 3.25, manual: 0, unbilled: { hours: 3.25, amount: 260 }, invoiced: { count: 0, amount: 0 } });

  const c = r.clients.find((c) => c.client === "Cedar");
  assert.deepEqual(c.today, { recorded: 2, billable: 2, amount: null });
  assert.equal(c.cycle.unbilled.amount, null);
  assert.equal(c.cycle.invoiced.amount, null);

  assert.deepEqual(r.totals, [
    { currency: "CAD", today: { recorded: 4.1, billable: 4.5, amount: 250 }, cycle: { recorded: 9.6, billable: 10, manual: 1, unbilled: 250, invoiced: 550 } },
    { currency: "USD", today: { recorded: 1, billable: 1.25, amount: 100 }, cycle: { recorded: 3, billable: 3.25, manual: 0, unbilled: 260, invoiced: 0 } },
  ]);
  assert.deepEqual(r.unassigned, { today: 0.75, sessions: 1 }, "sessions nobody assigned yet");
});

test("hidden: amounts become null and say so; hours stay", () => {
  const r = earnings({ entries: [rec("a", "A", "2026-12-13", 1, 1)], clients: { A: { rate: 50 } }, settings: {}, documents: [], now, hide: true });
  assert.equal(r.hidden, true);
  assert.deepEqual(r.clients[0].today, { recorded: 1, billable: 1, amount: null });
  assert.equal(r.clients[0].rate, null);
  assert.equal(r.totals[0].cycle.unbilled, null);
});

test("no clients, no work: empty lists", () => {
  assert.deepEqual(earnings({ entries: [], clients: {}, settings: {}, documents: [], now }), { today: "2026-12-13", period: "current", hidden: false, clients: [], totals: [], days: [], unassigned: { today: 0, sessions: 0 } });
});

// The Overview reads these: what was added by hand kept apart from what the recorder saw (manual
// work is never recorded evidence), each client's billing status, and the period's billable hours
// per day for its chart.
test("billable hours split into recorded work and work added by hand; a status per client; hours per day", () => {
  const clients = { A: { rate: 100 }, B: { rate: 50 }, C: { rate: 10 }, D: {} };
  const entries = [
    rec("a1", "A", "2026-12-02", 1, 1.25),
    man("a2", "A", "2026-12-02", 8),
    man("a3", "A", "2026-12-04", 2, { billable: false }),
    rec("b1", "B", "2026-12-03", 2, 2),
    man("d1", "D", "2026-12-13", 3),
  ];
  const documents = [{ client: "B", from: "2026-12-01", to: "2026-12-03", number: "1", entries: ["b1"], subtotal: 100 }];
  const r = earnings({ entries, clients, settings: {}, documents, now });
  const by = Object.fromEntries(r.clients.map((c) => [c.client, c]));
  assert.deepEqual([by.A.cycle.billable, by.A.cycle.manual, by.A.cycle.recorded], [9.25, 8, 1], "8 h added by hand are billable but not recorded");
  assert.deepEqual([by.A.status, by.B.status, by.C.status, by.D.status], ["ready", "invoiced", "none", "ready"]);
  assert.equal(by.D.cycle.unbilled.amount, null, "no rate: hours to bill, no amount");
  assert.equal(r.totals[0].cycle.manual, 11);
  assert.equal(r.days.length, 13, "Dec 1 to today");
  assert.deepEqual(r.days[1], { date: "2026-12-02", recorded: 1.25, manual: 8 }, "billable hours, by where they came from");
  assert.deepEqual(r.days.at(-1), { date: "2026-12-13", recorded: 0, manual: 3 });
  assert.ok(!JSON.stringify(r).match(/NaN|Infinity/));
});

test("the previous cycle: each client's cycle before this one, whole, with what is still unbilled in it", () => {
  const clients = { A: { rate: 100 }, W: { rate: 10, currency: "USD", schedule: { invoice: "week" } } };
  const entries = [rec("a0", "A", "2026-11-03", 2, 2), rec("a1", "A", "2026-11-30", 1, 1), rec("a2", "A", "2026-12-02", 1, 1), rec("w1", "W", "2026-12-01", 1, 1), rec("w2", "W", "2026-12-08", 1, 1)];
  const documents = [{ client: "A", from: "2026-11-01", to: "2026-11-15", number: "7", entries: ["a0"], subtotal: 200 }];
  const r = earnings({ entries, clients, settings: {}, documents, now, period: "previous" });
  const by = Object.fromEntries(r.clients.map((c) => [c.client, c]));
  assert.deepEqual([by.A.cycle.from, by.A.cycle.to, by.A.cycle.billable, by.A.cycle.unbilled.hours, by.A.status], ["2026-11-01", "2026-11-30", 3, 1, "ready"]);
  assert.deepEqual([by.W.cycle.from, by.W.cycle.to, by.W.cycle.billable], ["2026-11-30", "2026-12-06", 1]);
  assert.equal(r.period, "previous");
  assert.deepEqual([r.days[0].date, r.days.at(-1).date], ["2026-11-01", "2026-12-06"], "the days the cycles cover");
  assert.equal(r.today, "2026-12-13", "today stays today");
});

test("a client with a cap: the cycle carries it and what went over; the hours are the capped ones", () => {
  const out = earnings({ entries: [rec("a", "Spot", "2026-12-02", 20, 20), rec("b", "Spot", "2026-12-09", 12, 10, { over: 2 })], clients: { Spot: { rate: 100, maxHours: 30 } }, now });
  const [c] = out.clients;
  assert.equal(c.cycle.billable, 30);
  assert.equal(c.cycle.max, 30);
  assert.equal(c.cycle.over, 2);
  assert.equal(earnings({ entries: [rec("a", "Alder", "2026-12-02", 2, 2)], clients: { Alder: { rate: 100 } }, now }).clients[0].cycle.max, undefined, "no cap, none said");
});
