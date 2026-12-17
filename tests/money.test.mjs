// The app's numbers, checked apart from any page: lib/earnings.mjs and lib/stats.mjs on known
// entries, then GET /v1/earnings and GET /v1/analytics (lib/api.mjs, on this computer's book) on
// work added through the API. Every expected number below is worked out by hand in the comments.
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { earnings } from "../lib/earnings.mjs";
import { analytics } from "../lib/stats.mjs";
import { api } from "../lib/api.mjs";
import { localBook } from "../lib/book-local.mjs";

// Monday, December 14 2026, 3 pm.
const now = new Date("2026-12-14T15:00:00");
const rec = (key, client, date, recorded, hours, extra = {}) => ({ key, session: key, kind: "recorded", client, date, recorded, hours, billable: true, ...extra });
const man = (key, client, date, hours, extra = {}) => ({ key, kind: "manual", client, date, recorded: null, hours, billable: true, ...extra });
const clients = { Alder: { rate: 120 }, Birch: { rate: 95.5, currency: "USD", cycle: "week" }, Cedar: {} };

test("earnings by hand: each line at the rate, invoiced lines out of unbilled, per currency, today", () => {
  const entries = [
    rec("a1", "Alder", "2026-12-02", 1.3, 1.25), // 1.25 × 120 = 150.00, on invoice 0001
    rec("a2", "Alder", "2026-12-10", 0.8, 0.75), //  0.75 × 120 =  90.00
    man("a3", "Alder", "2026-12-11", 2), //          2 × 120 = 240.00, added by hand
    rec("a4", "Alder", "2026-12-12", 1, 1, { billable: false }), // recorded, not billed
    rec("a5", "Alder", "2026-11-28", 3, 3), //       last month: another cycle
    rec("b1", "Birch", "2026-12-14", 0.4, 0.33), //  0.33 × 95.5 = 31.515 → 31.52 (half up, to the cent)
    man("b2", "Birch", "2026-12-14", 1.5), //        1.5 × 95.5 = 143.25
    rec("b3", "Birch", "2026-12-09", 2, 2), //       last week: Birch's cycle is Dec 14–20
    man("c1", "Cedar", "2026-12-03", 2), //          no rate: hours, no amount
    rec("q1", null, "2026-12-14", 0.5, 0.5), //      nobody's yet
  ];
  const documents = [{ client: "Alder", number: "2026-0001", from: "2026-12-01", to: "2026-12-05", entries: ["a1"], subtotal: 150, total: 157.5 }];
  const e = earnings({ entries, clients, settings: { currency: "CAD" }, documents, now });
  const by = Object.fromEntries(e.clients.map((c) => [c.client, c]));

  assert.deepEqual(by.Alder.cycle, {
    kind: "month", from: "2026-12-01", to: "2026-12-31",
    recorded: 3.1, //   1.3 + 0.8 + 1 (billed or not; never the hand-added 2)
    billable: 4, //     1.25 + 0.75 + 2
    manual: 2,
    unbilled: { hours: 2.75, amount: 330 }, // 0.75 + 2 = 2.75 h; 90 + 240 = 330
    invoiced: { count: 1, amount: 150 },
  });
  assert.equal(by.Alder.status, "ready");
  assert.deepEqual(by.Birch.cycle.unbilled, { hours: 1.83, amount: 174.77 }); // 0.33 + 1.5; 31.52 + 143.25
  assert.deepEqual([by.Birch.cycle.from, by.Birch.cycle.to], ["2026-12-14", "2026-12-20"]);
  assert.deepEqual(by.Birch.today, { recorded: 0.4, billable: 1.83, amount: 174.77 });
  assert.deepEqual([by.Cedar.rate, by.Cedar.currency, by.Cedar.cycle.unbilled], [null, "CAD", { hours: 2, amount: null }]);
  // CAD: Alder 330 + Cedar (no rate) 0; USD apart, never added to CAD.
  assert.deepEqual(e.totals.map((t) => [t.currency, t.cycle.unbilled, t.cycle.billable, t.cycle.invoiced]), [["CAD", 330, 6, 150], ["USD", 174.77, 1.83, 0]]);
  assert.equal(e.unassigned.sessions, 1);
  // The previous cycle: Alder's November (3 h × 120), Birch's Dec 7–13 (2 h × 95.5).
  const prev = Object.fromEntries(earnings({ entries, clients, settings: { currency: "CAD" }, documents, now, period: "previous" }).clients.map((c) => [c.client, c.cycle.unbilled]));
  assert.deepEqual(prev, { Alder: { hours: 3, amount: 360 }, Birch: { hours: 2, amount: 191 }, Cedar: { hours: 0, amount: null } });
  // Hidden: no amount anywhere, the hours stay.
  const hidden = earnings({ entries, clients, documents, now, hide: true });
  assert.ok(hidden.clients.every((c) => c.rate === null && c.cycle.unbilled.amount === null && c.today.amount === null));
  assert.equal(hidden.clients.find((c) => c.client === "Alder").cycle.unbilled.hours, 2.75);
});

test("analytics by hand: the range per client, month and weekday; this cycle with its projection from five days worked", () => {
  const entries = [
    rec("n1", "Alder", "2026-11-20", 3.2, 3), //    Fri
    rec("d1", "Alder", "2026-12-01", 1.1, 1), //    Tue
    rec("d2", "Alder", "2026-12-02", 2, 2), //      Wed
    rec("d3", "Alder", "2026-12-03", 1.4, 1.5), //  Thu
    rec("d4", "Alder", "2026-12-04", 0.5, 0.5), //  Fri
    man("d7", "Alder", "2026-12-07", 1), //         Mon, by hand
    rec("d8", "Alder", "2026-12-08", 0.3, 0.25, { billable: false }), // Tue, recorded only
    rec("b1", "Birch", "2026-12-14", 0.4, 0.33), // Mon
  ];
  const a = analytics({ entries, clients, settings: { currency: "CAD" }, from: "2026-11-01", to: "2026-12-31", now });
  const cyc = Object.fromEntries(a.cycle.map((c) => [c.client, c]));
  // Alder's December to today: 1 + 2 + 1.5 + 0.5 + 1 = 6 h × 120 = 720; worked Dec 1, 2, 3, 4, 7, 8
  // (6 days, the 8th recorded only): 1 h a day. 14 of 31 days gone: 720 / 14 × 31 = 1,594.29;
  // 6 / 14 × 31 = 13.29 h.
  assert.deepEqual([cyc.Alder.hours, cyc.Alder.manual, cyc.Alder.recorded, cyc.Alder.amount, cyc.Alder.daysWorked, cyc.Alder.avgPerDay], [6, 1, 5.3, 720, 6, 1]);
  assert.deepEqual([cyc.Alder.projected, cyc.Alder.projectedHours], [1594.29, 13.29]);
  // Birch: one day worked, no projection.
  assert.deepEqual([cyc.Birch.hours, cyc.Birch.amount, cyc.Birch.projected, cyc.Birch.projectedHours], [0.33, 31.52, null, null]);
  assert.deepEqual([cyc.Cedar.hours, cyc.Cedar.amount], [0, null]);
  // The range: Alder 3 + 6 = 9 h, 1,080 CAD; Birch 0.33 h, 31.52 USD.
  assert.deepEqual(a.clients.map((c) => [c.client, c.hours, c.manual, c.recorded, c.amount]), [["Alder", 9, 1, 8.5, 1080], ["Birch", 0.33, 0, 0.4, 31.52], ["Cedar", 0, 0, 0, null]]);
  assert.deepEqual(a.currencies.map((c) => [c.currency, c.hours, c.amount]), [["CAD", 9, 1080], ["USD", 0.33, 31.52]]);
  assert.deepEqual(a.months, [
    { month: "2026-11", hours: 3, manual: 0, recorded: 3.2, amounts: { CAD: 360 }, byClient: { Alder: 360 } },
    { month: "2026-12", hours: 6.33, manual: 1, recorded: 5.7, amounts: { CAD: 720, USD: 31.52 }, byClient: { Alder: 720, Birch: 31.52 } },
  ]);
  // Mon 1 + 0.33, Tue 1, Wed 2, Thu 1.5, Fri 3 + 0.5.
  assert.deepEqual(a.byWeekday, [1.33, 1, 2, 1.5, 3.5, 0, 0]);
  // 8 days worked (Nov 20; Dec 1, 2, 3, 4, 7, 8, 14), 9.33 h: 1.17 h a day.
  assert.deepEqual([a.hours, a.manual, a.recorded, a.daysWorked, a.avgPerDay], [9.33, 1, 8.9, 8, 1.17]);
  // One client: only theirs.
  assert.deepEqual(analytics({ entries, clients, from: "2026-12-01", to: "2026-12-31", now, client: "Birch" }).clients.map((c) => [c.client, c.amount]), [["Birch", 31.52]]);
});

// --- Through the API, on this computer's book ---------------------------------------------------
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
async function book() {
  const home = mkdtempSync(join(tmpdir(), "ws-money-"));
  dirs.push(home);
  process.env.WORKSTUB_HOME = home;
  const call = api(localBook(), { now: () => now });
  const ok = async (method, path, body, q = {}) => { const r = await call(method, path, q, body); assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.body)}`); return r.body; };
  await ok("PATCH", "/v1/settings", { currency: "CAD" });
  await ok("PUT", "/v1/clients/Alder", { rate: 120 });
  await ok("PUT", "/v1/clients/Birch", { rate: 95.5, currency: "USD", cycle: "week" });
  await ok("PUT", "/v1/clients/Cedar", {});
  for (const [client, date, hours] of [["Alder", "2026-12-02", 1.25], ["Alder", "2026-12-10", 0.75], ["Alder", "2026-12-11", 2], ["Birch", "2026-12-14", 1.5], ["Birch", "2026-12-09", 2], ["Cedar", "2026-12-03", 2]]) await ok("POST", "/v1/entries", { client, date, hours, description: "Work" });
  return { call, ok };
}

test("GET /v1/earnings on known work: amounts per client and per currency, this cycle and the last", async () => {
  const { ok } = await book();
  const e = await ok("GET", "/v1/earnings");
  const by = Object.fromEntries(e.clients.map((c) => [c.client, c]));
  // Alder: 1.25 + 0.75 + 2 = 4 h × 120 = 480, all of it added by hand, none recorded.
  assert.deepEqual([by.Alder.cycle.billable, by.Alder.cycle.manual, by.Alder.cycle.recorded, by.Alder.cycle.unbilled], [4, 4, 0, { hours: 4, amount: 480 }]);
  // Birch, week of Dec 14: 1.5 × 95.5 = 143.25, all of it today.
  assert.deepEqual([by.Birch.cycle.from, by.Birch.cycle.unbilled, by.Birch.today.amount], ["2026-12-14", { hours: 1.5, amount: 143.25 }, 143.25]);
  assert.deepEqual(by.Cedar.cycle.unbilled, { hours: 2, amount: null });
  assert.deepEqual(e.totals.map((t) => [t.currency, t.cycle.unbilled]), [["CAD", 480], ["USD", 143.25]]);
  // Last cycle: Alder's November (nothing), Birch's Dec 7–13: 2 × 95.5 = 191.
  const prev = await ok("GET", "/v1/earnings", null, { period: "previous" });
  assert.deepEqual(prev.clients.map((c) => [c.client, c.status, c.cycle.unbilled.amount]), [["Alder", "none", 0], ["Birch", "ready", 191], ["Cedar", "none", null]]);
  const hidden = await ok("GET", "/v1/earnings", null, { hide: "1" });
  assert.deepEqual(hidden.totals.map((t) => t.cycle.unbilled), [null, null]);
});

test("GET /v1/analytics on known work: the range per client, currency, month and weekday", async () => {
  const { call, ok } = await book();
  const a = await ok("GET", "/v1/analytics", null, { from: "2026-12-01", to: "2026-12-31" });
  // Alder 4 h × 120 = 480; Birch (2 + 1.5) × 95.5 = 334.25; Cedar 2 h, no rate.
  assert.deepEqual(a.clients.map((c) => [c.client, c.hours, c.manual, c.recorded, c.amount]), [["Alder", 4, 4, 0, 480], ["Birch", 3.5, 3.5, 0, 334.25], ["Cedar", 2, 2, 0, null]]);
  assert.deepEqual(a.currencies.map((c) => [c.currency, c.hours, c.amount]), [["CAD", 6, 480], ["USD", 3.5, 334.25]]);
  assert.deepEqual(a.months, [{ month: "2026-12", hours: 9.5, manual: 9.5, recorded: 0, amounts: { CAD: 480, USD: 334.25 }, byClient: { Alder: 480, Birch: 334.25 } }]);
  // Mon 1.5 (Dec 14), Wed 1.25 + 2 (Dec 2, 9), Thu 0.75 + 2 (Dec 10, 3), Fri 2 (Dec 11).
  assert.deepEqual(a.byWeekday, [1.5, 0, 3.25, 2.75, 2, 0, 0]);
  // 6 days worked, 9.5 h: 1.58 h a day.
  assert.deepEqual([a.hours, a.daysWorked, a.avgPerDay], [9.5, 6, 1.58]);
  // This cycle: Alder's December so far (3 days worked: no projection), Birch's week (143.25).
  assert.deepEqual(a.cycle.map((c) => [c.client, c.hours, c.amount, c.projected]), [["Alder", 4, 480, null], ["Birch", 1.5, 143.25, null], ["Cedar", 2, null, null]]);
  assert.equal((await call("GET", "/v1/analytics", { from: "2026-12-01", to: "2026-12-31", client: "Nobody" })).status, 404);
});
