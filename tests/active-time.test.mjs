import assert from "node:assert/strict";
import { test } from "node:test";
import { activeByDay } from "../lib/deliver.mjs";
import { activeMs } from "../lib/sessions.mjs";

const T0 = Date.parse("2026-12-10T14:00:00Z");
const ev = (min, kind) => ({ t: new Date(T0 + min * 60_000).toISOString(), ev: kind });
const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);
const byDay = (events) => total(activeByDay(events.map((e) => e.t), [], events.map((e) => e.ev)));

test("a long tool run counts: the agent was busy from the prompt until the tool finished", () => {
  const events = [ev(0, "prompt"), ev(25, "tool"), ev(26, "stop")];
  assert.equal(activeMs(events), 26 * 60_000);
  assert.equal(byDay(events), 26 * 60_000);
});

test("the user's own long pause between a reply and the next message still doesn't count", () => {
  const events = [ev(0, "prompt"), ev(2, "stop"), ev(40, "prompt"), ev(41, "stop")];
  assert.equal(activeMs(events), 3 * 60_000);
  assert.equal(byDay(events), 3 * 60_000);
});

test("an interrupted turn (no stop, the user writes next) isn't counted as busy", () => {
  const events = [ev(0, "prompt"), ev(1, "tool"), ev(50, "prompt"), ev(51, "stop")];
  assert.equal(activeMs(events), 2 * 60_000);
});

test("busy time is capped at two hours, in case a session hangs", () => {
  const events = [ev(0, "prompt"), ev(180, "tool"), ev(181, "stop")];
  assert.equal(activeMs(events), 60_000);
});

test("events without kinds keep the ten-minute rule", () => {
  assert.equal(activeMs([{ t: ev(0).t }, { t: ev(25).t }, { t: ev(26).t }]), 60_000);
});

test("a short session counts only its recorded time, with no minimum", () => {
  const events = [ev(0, "prompt"), { t: new Date(T0 + 20_000).toISOString(), ev: "stop" }];
  assert.equal(activeMs(events), 20_000);
  assert.equal(byDay(events), 20_000);
});
