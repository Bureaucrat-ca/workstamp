import assert from "node:assert/strict";
import { test } from "node:test";
import { entries, entryKey, localDate, periodEnd, periodStart, totals } from "../lib/deliver.mjs";

const at = (s) => new Date(s); // local time, as the computer sees it

test("weeks start Monday, months on the 1st, two-week periods follow the anchor week", () => {
  assert.equal(localDate(periodStart("week", at("2026-12-10T15:00"))), "2026-12-07");
  assert.equal(localDate(periodStart("month", at("2026-12-10T15:00"))), "2026-12-01");
  assert.equal(localDate(periodEnd("month", periodStart("month", at("2026-12-10")))), "2027-01-01");
  const anchor = at("2026-12-01T09:00"); // a Tuesday; its week starts Nov 30
  assert.equal(localDate(periodStart("2weeks", at("2026-12-10"), anchor)), "2026-11-30");
  assert.equal(localDate(periodStart("2weeks", at("2026-12-15"), anchor)), "2026-12-14");
});

test("a session crossing a period's end is split between periods, never counted twice", () => {
  const times = [];
  for (let m = 0; m <= 120; m += 5) times.push(new Date(at("2026-12-06T23:00").getTime() + m * 60e3).toISOString());
  const s = { id: "claude-code-x", agent: "claude-code", times, files: [], tools: 0, chain: { head: "h" }, cwd: "/w" };
  const week1 = entries([s], periodStart("week", at("2026-12-06")).toISOString(), at("2026-12-07T00:00").toISOString());
  const week2 = entries([s], at("2026-12-07T00:00").toISOString(), at("2026-12-14T00:00").toISOString());
  assert.equal(week1.length, 1);
  assert.equal(week2.length, 1);
  const whole = entries([s], at("2026-12-01").toISOString(), at("2026-12-31").toISOString());
  assert.equal(week1[0].recorded + week2[0].recorded, whole.reduce((a, e) => a + e.recorded, 0));
  assert.equal(week1[0].date, "2026-12-06");
  assert.equal(week2[0].date, "2026-12-07");
});

test("billable hours default to recorded time and can be changed per entry", () => {
  const times = Array.from({ length: 13 }, (_, i) => new Date(at("2026-12-08T10:00").getTime() + i * 5 * 60e3).toISOString());
  const s = { id: "codex-y", agent: "codex", times, files: [], tools: 0, chain: { head: "h" }, cwd: "/w" };
  const range = [at("2026-12-07").toISOString(), at("2026-12-14").toISOString()];
  const [e] = entries([s], ...range);
  assert.equal(e.billable, 1);
  const [adj] = entries([s], ...range, { [entryKey("codex-y", "2026-12-08")]: 0.5 });
  assert.equal(adj.billable, 0.5);
  assert.equal(adj.adjusted, true);
  assert.deepEqual(totals([adj], 100), { recorded: 3600e3, billable: 0.5, amount: 50 });
});

test("deliveries: on the billing day less the days before it, each from where the last one stopped", async () => {
  const { deliveries } = await import("../lib/deliver.mjs");
  const start = periodStart("month", at("2026-11-15")).toISOString();
  // Monthly, on the day after the cycle: the whole month.
  const whole = deliveries("month", start, at("2027-01-01T08:00"), start, 0);
  assert.deepEqual(whole.map((p) => [p.first, p.last, p.cycle.from, p.cycle.to]), [["2026-11-01", "2026-11-30", "2026-11-01", "2026-11-30"], ["2026-12-01", "2026-12-31", "2026-12-01", "2026-12-31"]]);
  // Three days before: sent Nov 28 (work to Nov 27), then Dec 29 (Nov 28 to Dec 28): nothing between, nothing twice.
  const early = deliveries("month", start, at("2026-12-29T08:00"), start, 3);
  assert.deepEqual(early.map((p) => [p.first, p.last, p.cycle.to]), [["2026-11-01", "2026-11-27", "2026-11-30"], ["2026-11-28", "2026-12-28", "2026-12-31"]]);
  assert.deepEqual(deliveries("month", start, at("2026-12-28T23:00"), start, 3).length, 1, "not before the day");
  // Weekly, ten days before (more than a week): still one per week, back to back.
  const wk = deliveries("week", periodStart("week", at("2026-12-01")).toISOString(), at("2026-12-23T08:00"), undefined, 10);
  for (let i = 1; i < wk.length; i++) assert.equal(wk[i].from, wk[i - 1].until);
  assert.ok(wk.length === 3 && wk.slice(1).every((p) => (Date.parse(p.until) - Date.parse(p.from)) / 864e5 > 6 && (Date.parse(p.until) - Date.parse(p.from)) / 864e5 < 8), JSON.stringify(wk));
  assert.deepEqual(deliveries("off", start, at("2027-06-01"), start, 0), []);
});
