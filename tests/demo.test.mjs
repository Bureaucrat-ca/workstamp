// The demo workspace (tests/demo/dataset.mjs): the same month every time, consistent, and made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, CLIENTS } from "./demo/dataset.mjs";

test("the same month every time; every session inside its own day", () => {
  assert.deepEqual(demo("2026-11"), demo("2026-11"));
  const d = demo("2026-11");
  for (const s of d.sessions) {
    const a = new Date(s.start), b = new Date(Date.parse(s.start) + s.minutes * 60e3);
    assert.equal(a.toDateString(), new Date(b - 1).toDateString(), `${s.id} crosses midnight`);
    assert.equal(a.getMonth(), 10, s.id);
    assert.ok(s.summary && s.files.length, s.id);
  }
  assert.equal(new Set(d.sessions.map((s) => s.id)).size, d.sessions.length);
});

test("weekdays are workdays: on weekends only the contractor's own projects, in any month", () => {
  for (const month of ["2026-11", "2026-12", "2027-02", "2027-08"]) for (const s of demo(month).sessions) {
    const wd = new Date(s.start).getDay();
    if (wd === 0 || wd === 6) assert.equal(s.client, "Personal projects", `${month}: ${s.summary}`);
  }
});

test("a full month of work: about 120 billable hours over four weeks, a weekend or two, uneven days", () => {
  const d = demo("2026-11");
  const days = new Set([...d.sessions.map((s) => new Date(s.start).getDate()), ...d.manual.map((m) => +m.date.slice(8))]);
  assert.ok(days.size >= 20 && days.size <= 24, `${days.size} days`);
  const billable = d.sessions.filter((s) => CLIENTS[s.client]?.billable).reduce((a, s) => a + s.minutes / 60, 0) + d.manual.reduce((a, m) => a + m.hours, 0);
  assert.ok(billable > 110 && billable < 130, `${billable} h`);
  assert.ok(new Set(d.sessions.map((s) => s.client).filter(Boolean)).size === 4, "three clients and one's own projects");
  const perDay = new Map();
  for (const s of d.sessions) { const k = new Date(s.start).getDate(); perDay.set(k, (perDay.get(k) || 0) + s.minutes); }
  assert.ok(new Set(perDay.values()).size > 8, "days differ");
  assert.ok(d.sessions.some((s) => s.agent === "codex") && d.sessions.some((s) => s.agent === "claude-code"));
  assert.equal(d.sessions.filter((s) => s.client === null).length, 1, "one session to assign");
  for (const s of d.sessions) assert.ok(s.client === null || CLIENTS[s.client], s.client);
});

test("sessions overlap only where meant to: a Codex session beside a Claude Code one", () => {
  const list = demo("2026-11").sessions.map((s) => [Date.parse(s.start), Date.parse(s.start) + s.minutes * 60e3, s]).sort((x, y) => x[0] - y[0]);
  const overlaps = [];
  for (let i = 1; i < list.length; i++) if (list[i][0] < list[i - 1][1]) overlaps.push([list[i - 1][2].agent, list[i][2].agent]);
  assert.deepEqual(overlaps, [["claude-code", "codex"]]);
});

test("through: the month up to a day, for a workspace that is part way through it", () => {
  const d = demo("2026-12", { through: 10 });
  assert.ok(d.sessions.every((s) => new Date(s.start).getDate() <= 10));
  assert.ok(d.manual.every((m) => m.date <= "2026-12-10"));
  assert.ok(d.sessions.length > 5);
});
