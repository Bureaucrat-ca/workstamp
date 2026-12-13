import assert from "node:assert/strict";
import { test } from "node:test";
import { duePeriods, entries, entryKey, localDate, periodEnd, periodStart, totals } from "../lib/deliver.mjs";

const at = (s) => new Date(s); // local time, as the computer sees it

test("weeks start Monday, months on the 1st, two-week periods follow the anchor week", () => {
  assert.equal(localDate(periodStart("week", at("2026-12-10T15:00"))), "2026-12-07");
  assert.equal(localDate(periodStart("month", at("2026-12-10T15:00"))), "2026-12-01");
  assert.equal(localDate(periodEnd("month", periodStart("month", at("2026-12-10")))), "2027-01-01");
  const anchor = at("2026-12-01T09:00"); // a Tuesday; its week starts Nov 30
  assert.equal(localDate(periodStart("2weeks", at("2026-12-10"), anchor)), "2026-11-30");
  assert.equal(localDate(periodStart("2weeks", at("2026-12-15"), anchor)), "2026-12-14");
});

test("due periods are whole, back to back, and only once they've ended", () => {
  const next = periodStart("week", at("2026-12-01"));
  const due = duePeriods("week", next.toISOString(), at("2026-12-23T08:00"));
  assert.deepEqual(due.map((p) => [localDate(p.from), localDate(p.until)]), [["2026-11-30", "2026-12-07"], ["2026-12-07", "2026-12-14"], ["2026-12-14", "2026-12-21"]]);
  for (let i = 1; i < due.length; i++) assert.equal(due[i].from, due[i - 1].until);
  assert.deepEqual(duePeriods("off", next.toISOString(), at("2027-06-01")), []);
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
