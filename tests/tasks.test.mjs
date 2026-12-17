// Tasks within a session (workstub task): each task runs from its event (or the prompt of the
// turn it was named in) to the next task or the session's end, still split at midnight. Work
// before the first task is an unnamed stretch with the old key; tasks add keys only when task
// events exist. Records go through the real recorder (tests/sample.mjs: recordPayloads).
process.env.TZ = "America/Toronto";
import "./tmp.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { offsetAt, recordPayloads } from "./sample.mjs";
import { activeMs, sessions } from "../lib/sessions.mjs";
import { dayEntries } from "../lib/deliver.mjs";
import { api } from "../lib/api.mjs";
import { localBook } from "../lib/book-local.mjs";
import { saveAssignments } from "../lib/clients.mjs";

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
beforeEach(() => { const d = mkdtempSync(join(tmpdir(), "ws-tasks-")); dirs.push(d); process.env.WORKSTUB_HOME = d; });

const T0 = Date.parse("2026-12-08T10:00:00-05:00"), MIN = 60e3;
// One session's events at minutes from T0: ["start"], ["prompt"], ["tool"], ["stop"], ["end"],
// ["task", "line"], ["update", "line"].
function record(id, steps, t0 = T0) {
  const HOOK = { start: "SessionStart", prompt: "UserPromptSubmit", tool: "PostToolUse", stop: "Stop", end: "SessionEnd", task: "WorkstubTask", update: "WorkstubTask" };
  recordPayloads("claude-code", steps.map(([m, kind, text]) => {
    const ms = t0 + m * MIN;
    const p = { session_id: id, hook_event_name: HOOK[kind], ...(kind === "task" || kind === "update" ? { task: text, ...(kind === "update" ? { update: "1" } : {}) } : { cwd: "/w/acme" }), ...(kind === "tool" ? { tool_name: "Bash", tool_input: { command: "npm test" } } : {}) };
    return { ms, p, zone: offsetAt(ms) };
  }));
  return sessions().find((s) => s.id === `claude-code-${id}`);
}
const brief = (list) => list.map((e) => [e.key.replace(/^claude-code-\w+\|/, ""), e.summary, e.recorded / MIN]);
const work = (from, to, step = 4) => { const out = []; for (let m = from; m <= to; m += step) out.push([m, "tool"]); return out; };

test("a session with no task events: one entry per day with the old key, as before", () => {
  const s = record("old", [[0, "start"], [0, "prompt"], ...work(4, 40), [41, "stop"], [42, "end"]]);
  const list = dayEntries(s, "Fixed the build");
  assert.deepEqual(brief(list), [["2026-12-08", "Fixed the build", 42]]);
  assert.equal(list[0].key, "claude-code-old|2026-12-08");
});

test("a task named in the first turn takes the whole session: no unnamed stretch", () => {
  const s = record("one", [[0, "start"], [1, "prompt"], [2, "task", "Fix tax rounding"], ...work(4, 40), [41, "stop"], [42, "end"]]);
  assert.deepEqual(brief(dayEntries(s, "ignored")), [["2026-12-08|1", "Fix tax rounding", 42]]);
});

test("work before the first task is an unnamed stretch with the old key; the task starts at its turn's prompt", () => {
  const s = record("two", [[0, "start"], [0, "prompt"], ...work(4, 20), [21, "stop"], [25, "prompt"], [26, "tool"], [27, "task", "Add French invoices"], ...work(30, 50), [51, "stop"], [52, "end"]]);
  const list = dayEntries(s, "Answered questions");
  // The gap after the first reply (21 to 25) is the stretch it follows; the task runs from 25.
  assert.deepEqual(brief(list), [["2026-12-08", "Answered questions", 25], ["2026-12-08|1", "Add French invoices", 27]]);
  assert.equal(list[1].start, new Date(T0 + 25 * MIN).toISOString());
  assert.equal(list.reduce((a, e) => a + e.recorded, 0), s.active, "the stretches add up to the session");
});

test("--update renames the current task; a second task in the same turn starts at its own event", () => {
  const s = record("upd", [[0, "start"], [0, "prompt"], [1, "task", "Fix rounding"], ...work(4, 12), [13, "update", "Fix rounding and totals"], ...work(16, 20), [21, "task", "Update the changelog"], ...work(24, 28), [29, "stop"], [30, "end"]]);
  assert.deepEqual(brief(dayEntries(s)), [["2026-12-08|1", "Fix rounding and totals", 21], ["2026-12-08|2", "Update the changelog", 9]]);
});

test("--update with no task yet starts the first one", () => {
  const s = record("upd0", [[0, "start"], [0, "prompt"], [1, "update", "Review the billing code"], ...work(4, 8), [9, "end"]]);
  assert.deepEqual(brief(dayEntries(s)), [["2026-12-08|1", "Review the billing code", 9]]);
});

test("a task event inside a turn doesn't change the time: a long build after it still counts", () => {
  const steps = [[0, "start"], [0, "prompt"], [1, "task", "Run the slow suite"], [61, "tool"], [62, "stop"], [63, "end"]];
  const s = record("long", steps);
  assert.equal(s.active, 63 * MIN, "prompt to task to a tool an hour later is the agent's busy time");
  const plain = record("plain", steps.filter(([, k]) => k !== "task"));
  assert.equal(s.active, plain.active);
  assert.equal(activeMs([]), 0);
});

test("a task across midnight is split there, keeping its number on both days", () => {
  const t0 = Date.parse("2026-12-08T23:30:00-05:00");
  const s = record("night", [[0, "start"], [0, "prompt"], [1, "task", "Migrate the database"], ...work(4, 56), [57, "stop"], [58, "end"]], t0);
  assert.deepEqual(brief(dayEntries(s)), [["2026-12-08|1", "Migrate the database", 30], ["2026-12-09|1", "Migrate the database", 28]]);
});

test("a session with no time recorded makes no entry, even with a task: nothing is added", () => {
  const s = record("blip", [[0, "start"], [0, "task", "Bump a version"]]);
  assert.deepEqual(brief(dayEntries(s)), []);
});

test("a session of a few seconds makes an entry of those seconds: nothing is added, nothing dropped", () => {
  const s = record("tick", [[0, "start"], [0, "prompt"], [0.25, "stop"]]);
  assert.deepEqual(dayEntries(s).map((e) => e.recorded), [15_000]);
});

// The owner's rule: the same time is never billed twice. Within one session a task "started
// before the last one closed" ends that one, so the invoice is the union of the session's time.
test("two tasks in one session, the second started mid-turn: the invoice total is the session's time, each task its own line", async () => {
  const s = record("inv", [[0, "start"], [0, "prompt"], [0, "task", "Fix tax rounding"], ...work(4, 28), [30, "task", "Add French invoices"], ...work(32, 56), [59, "stop"], [60, "end"]]);
  saveAssignments({ [s.id]: { client: "Alder", at: "2026-12-01T00:00:00Z" } });
  const call = api(localBook(), { now: () => new Date("2026-12-09T15:00:00Z") });
  assert.equal((await call("PUT", "/v1/clients/Alder", {}, { rate: 100 })).status, 200);
  const r = (await call("POST", "/v1/documents", {}, { client: "Alder", from: "2026-12-08", to: "2026-12-08", preview: true })).body;
  assert.deepEqual(r.lines.map((e) => [e.description, e.hours]), [["Fix tax rounding", 0.5], ["Add French invoices", 0.5]]);
  assert.equal(r.hours, 1, "the union of the time: 10:00 to 11:00");
  assert.equal(r.hours * 3600e3, s.active);
});

test("an invoice listing a task's entry holds its session for its client", async () => {
  const { invoicedClients, invoiceOf } = await import("../lib/invoiced.mjs");
  const docs = [{ number: "2026-0001", client: "Alder", entries: ["claude-code-x|2026-12-08|2", "claude-code-y|2026-12-08"] }];
  assert.deepEqual([...invoicedClients(docs)], [["claude-code-x", "Alder"], ["claude-code-y", "Alder"]]);
  const of = invoiceOf(docs);
  assert.equal(of({ key: "claude-code-x|2026-12-08|2", billable: true, hours: 1 })?.number, "2026-0001");
  assert.equal(of({ key: "claude-code-x|2026-12-08|1", billable: true, hours: 1, client: "Alder", date: "2026-12-08" }), null, "the task next to it isn't on it");
});

// The owner's rounding (2026-12-14): each entry is billed its exact time (to 2 decimals); each
// client's day rounds to the nearest quarter hour, the difference going to the day's largest line
// nobody set, so the lines add up to the total. Hours you set and invoiced work never change.
test("three 7-minute tasks on one day for one client: the day is 0.25 h and its lines add up to it, everywhere", async () => {
  const s = record("seven", [[0, "start"], [0, "prompt"], [0, "task", "Fix rounding"], [4, "tool"], [7, "task", "Add a test"], [11, "tool"], [14, "task", "Update the changelog"], [18, "tool"], [21, "stop"], [21, "end"]]);
  saveAssignments({ [s.id]: { client: "Alder", at: "2026-12-01T00:00:00Z" } });
  const call = api(localBook(), { now: () => new Date("2026-12-08T20:00:00Z") });
  assert.equal((await call("PUT", "/v1/clients/Alder", {}, { rate: 100 })).status, 200);
  const sum = (l) => Math.round(l.reduce((a, e) => a + e.hours, 0) * 100) / 100;
  const list = (await call("GET", "/v1/entries", { from: "2026-12-08", to: "2026-12-08" })).body.entries;
  assert.deepEqual(list.map((e) => e.recorded), [0.12, 0.12, 0.12]);
  assert.equal(sum(list), 0.25, "the Work log and the API");
  const p = (await call("POST", "/v1/documents", {}, { client: "Alder", from: "2026-12-08", to: "2026-12-08", preview: true })).body;
  assert.equal(p.hours, 0.25);
  assert.equal(sum(p.lines), 0.25);
  assert.equal(p.subtotal, 25);
  const e = (await call("GET", "/v1/earnings", {})).body;
  assert.equal(e.clients[0].today.billable, 0.25, "earnings and the status line");
  // Hours you set stay as set; the rest of the day still rounds.
  const first = list.find((x) => x.description === "Fix rounding");
  assert.equal((await call("PATCH", `/v1/entries/${encodeURIComponent(first.key)}`, {}, { hours: 1 })).status, 200);
  const after = (await call("GET", "/v1/entries", { from: "2026-12-08", to: "2026-12-08" })).body.entries;
  assert.equal(after.find((x) => x.key === first.key).hours, 1);
  assert.equal(sum(after), 1.25);
});

test("invoiced work keeps the hours its invoice billed, whatever the day's rounding does later", async () => {
  const s = record("inv2", [[0, "start"], [0, "prompt"], [0, "task", "Fix rounding"], [4, "tool"], [7, "task", "Add a test"], [11, "tool"], [14, "end"]]);
  saveAssignments({ [s.id]: { client: "Alder", at: "2026-12-01T00:00:00Z" } });
  const call = api(localBook(), { now: () => new Date("2026-12-08T20:00:00Z") });
  await call("PUT", "/v1/clients/Alder", {}, { rate: 100 });
  await call("PATCH", "/v1/settings", {}, { name: "Maya" });
  const made = await call("POST", "/v1/documents", {}, { client: "Alder", from: "2026-12-08", to: "2026-12-08", make: ["invoice"] });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const billed = Object.fromEntries((await call("GET", "/v1/entries", { from: "2026-12-08", to: "2026-12-08" })).body.entries.map((e) => [e.key, e.hours]));
  assert.equal(Object.values(billed).reduce((a, h) => a + h, 0), 0.25);
  // More work that day for the same client, from another session.
  const t = record("more", [[30, "start"], [30, "prompt"], [34, "tool"], [40, "tool"], [45, "end"]]);
  saveAssignments({ [s.id]: { client: "Alder", at: "2026-12-01T00:00:00Z" }, [t.id]: { client: "Alder", at: "2026-12-01T00:00:00Z" } });
  const now = (await call("GET", "/v1/entries", { from: "2026-12-08", to: "2026-12-08" })).body.entries;
  for (const [k, h] of Object.entries(billed)) assert.equal(now.find((e) => e.key === k).hours, h, "as invoiced");
  assert.equal(Math.round(now.reduce((a, e) => a + e.hours, 0) * 100) / 100, 0.5, "the new work rounds the day");
});
