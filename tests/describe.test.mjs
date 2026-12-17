// Descriptions for sessions nobody described (lib/describe.mjs, skills/describe): which sessions
// need one, their chats in short within a budget, and the lines the agent writes for them.
import "./tmp.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { briefChat, parseChat } from "../lib/chat.mjs";
import { BUDGET, checkDue, descriptionProblem, dueFile, parseDescriptions, saveDescriptions, toDescribe, undescribed } from "../lib/describe.mjs";
import { hashEvent } from "../lib/store.mjs";
import { entriesIn } from "../lib/book.mjs";
import { localBook } from "../lib/book-local.mjs";
import { saveSummary } from "../lib/clients.mjs";
import { sessions } from "../lib/sessions.mjs";
import { offsetAt, recordPayloads } from "./sample.mjs";

const MIN = 60e3, NOW = Date.parse("2026-12-10T18:00:00Z");
const T = (min) => new Date(Date.parse("2026-12-10T15:00:00Z") + min * MIN).toISOString();
const claudeLines = (lines) => lines.map((l) => JSON.stringify({ sessionId: "c1", cwd: "/w/acme", isSidechain: false, ...l })).join("\n") + "\n";
const you = (min, content) => ({ type: "user", timestamp: T(min), message: { role: "user", content } });
const agent = (min, content) => ({ type: "assistant", timestamp: T(min), message: { role: "assistant", content } });

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ws-describe-"));
  process.env.WORKSTUB_HOME = join(dir, "home");
  process.env.CLAUDE_CONFIG_DIR = join(dir, "claude");
  process.env.CODEX_HOME = join(dir, "codex");
  process.env.WORKSTUB_API = "http://127.0.0.1:9";
  mkdirSync(process.env.WORKSTUB_HOME, { recursive: true });
});

// A recorded session: `minutes` of work (a tool call every 4 minutes), with a transcript unless
// transcript is false; it ends (SessionEnd) unless open.
function session(id, { minutes = 60, start = T(0), transcript = true, imported = false, open = false, tools = true } = {}) {
  const t0 = Date.parse(start), cwd = "/w/acme";
  let path;
  if (transcript) {
    path = join(dir, `${id}.jsonl`);
    writeFileSync(path, claudeLines([you(0, `Fix the deploy script for ${id}`), agent(1, [{ type: "text", text: "Fixed the TLS check." }])]));
  }
  const items = [], add = (p, m) => { const ms = t0 + m * MIN; items.push({ ms, zone: offsetAt(ms), p: { session_id: id, cwd, ...(path ? { transcript_path: path } : {}), ...p } }); };
  add({ hook_event_name: "SessionStart", source: "startup" }, 0);
  add({ hook_event_name: "UserPromptSubmit", prompt: "go" }, 0);
  for (let m = 4; m < minutes; m += 4) add(tools ? { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" } } : { hook_event_name: "Stop" }, m);
  if (!open) add({ hook_event_name: "SessionEnd", reason: "exit" }, minutes);
  recordPayloads("claude-code", items);
  if (imported) {
    // Imported records carry src: "import" on each event, chained like any other.
    for (const m of readdirSync(join(process.env.WORKSTUB_HOME, "records"))) {
      const f = join(process.env.WORKSTUB_HOME, "records", m, `claude-code-${id}.jsonl`);
      if (existsSync(f)) rechain(f);
    }
  }
  return `claude-code-${id}`;
}
function rechain(file) {
  let prev = "0".repeat(64);
  const out = readFileSync(file, "utf8").trim().split("\n").map((l) => {
    const { prev: _p, h: _h, ...e } = JSON.parse(l);
    const event = { ...e, src: "import" }, h = hashEvent(prev, event);
    const r = JSON.stringify({ ...event, prev, h });
    prev = h;
    return r;
  });
  writeFileSync(file, out.join("\n") + "\n");
}
const ids = (list) => list.map((x) => x.id).sort();
const write = (name, value) => writeFileSync(join(process.env.WORKSTUB_HOME, name), JSON.stringify(value));

test("sessions that did work (billable or not), ended, and have no description are the ones to describe", async () => {
  const done = session("done");
  const summarized = session("summarized");
  mkdirSync(join(process.env.WORKSTUB_HOME, "summaries"));
  writeFileSync(join(process.env.WORKSTUB_HOME, "summaries", `${summarized}.md`), "Fixed the build\n");
  const edited = session("edited");
  const short = session("short", { minutes: 5 }); // 0.08 h: billed exactly, its day rounds (lib/book.mjs: roundDays)
  const talk = session("talk", { tools: false }); // no tool calls: no work done
  const running = session("running", { open: true, start: new Date(NOW - 20 * MIN).toISOString(), minutes: 16 });
  const idle = session("idle", { open: true }); // no SessionEnd, but quiet for hours: ended
  const personal = session("personal");
  const unbilled = session("unbilled"); // not billable: still listed in the Work log, so described
  const imported = session("imported", { imported: true });
  const gone = session("gone", { transcript: false });
  write("adjustments.json", { [`${edited}|2026-12-10`]: { description: "Reviewed the release" }, [`${unbilled}|2026-12-10`]: { billable: false } });
  write("assignments.json", { [personal]: { client: null, at: T(0) }, [done]: { client: "Acme", at: T(0) } });

  const all = await undescribed({ now: NOW });
  assert.deepEqual(ids(all), [done, gone, idle, imported, short, unbilled].sort());
  const d = all.find((x) => x.id === done);
  assert.equal(d.short, d.short.match(/^s_[0-9a-f]{6}$/)[0]);
  assert.equal(d.client, "Acme");
  assert.equal(d.hours, 1);
  assert.ok(!all.some((x) => [summarized, edited, talk, running, personal].includes(x.id)));
  assert.deepEqual(ids(await undescribed({ now: NOW, imported: true })), [imported]);
  // Only those with a chat on this computer can be described here.
  assert.deepEqual(ids(await undescribed({ now: NOW, chat: true })), [done, idle, imported, short, unbilled].sort());
});

test("a batch: each session with its chat in short; listed sessions are left to that agent for a while", async () => {
  for (const n of ["a", "b", "c"]) session(n);
  const first = await toDescribe({ now: NOW, limit: 2 });
  assert.equal(first.sessions.length, 2);
  assert.equal(first.total, 3);
  assert.match(first.sessions[0].chat, /you: Fix the deploy script for/);
  assert.match(first.sessions[0].chat, /agent: Fixed the TLS check\./);
  // Another agent asking meanwhile gets the rest, not the same ones.
  const second = await toDescribe({ now: NOW + MIN, limit: 2 });
  assert.equal(second.sessions.length, 1);
  assert.ok(!first.sessions.some((s) => s.id === second.sessions[0].id));
  // After half an hour they are offered again.
  assert.equal((await toDescribe({ now: NOW + 31 * MIN, limit: 5 })).sessions.length, 3);
});

test("saving descriptions: one line per session, never over one already written, and only client-facing lines", async () => {
  const a = session("a"), b = session("b"), c = session("c");
  const { sessions: list } = await toDescribe({ now: NOW });
  const short = (id) => list.find((s) => s.id === id).short;
  mkdirSync(join(process.env.WORKSTUB_HOME, "summaries"), { recursive: true });
  writeFileSync(join(process.env.WORKSTUB_HOME, "summaries", `${c}.md`), "Written by the user\n");
  const r = saveDescriptions(parseDescriptions([
    `${short(a)} Fixed the deploy script's TLS check`,
    `${short(b)}: 12 tool calls across 3 files`,
    `${short(c)} Something else`,
    "s_000000 Nothing",
    "",
  ].join("\n")));
  assert.deepEqual(r.map((x) => x.status), ["saved", "refused", "kept", "unknown"]);
  assert.equal(readFileSync(join(process.env.WORKSTUB_HOME, "summaries", `${a}.md`), "utf8"), "Fixed the deploy script's TLS check\n");
  assert.equal(readFileSync(join(process.env.WORKSTUB_HOME, "summaries", `${c}.md`), "utf8"), "Written by the user\n", "never overwritten");
  assert.ok(!existsSync(join(process.env.WORKSTUB_HOME, "summaries", `${b}.md`)));
  assert.deepEqual(ids(await undescribed({ now: NOW + 31 * MIN })), [b]);
});

// Tasks name their own work (workstub task): only a stretch no task line names is described, and
// its chat is the part said before the first task.
function withTasks(id, { unnamed = true } = {}) {
  const t0 = Date.parse(T(0)), cwd = "/w/acme", path = join(dir, `${id}.jsonl`);
  writeFileSync(path, claudeLines([you(0, "Why does the deploy fail?"), agent(1, [{ type: "text", text: "Its TLS check rejects the new host." }]), you(30, "Add French invoices"), agent(59, [{ type: "text", text: "Added French invoices." }])]));
  const items = [], add = (p, m) => { const ms = t0 + m * MIN; items.push({ ms, zone: offsetAt(ms), p: { session_id: id, ...(p.hook_event_name === "WorkstubTask" ? {} : { cwd, transcript_path: path }), ...p } }); };
  add({ hook_event_name: "SessionStart", source: "startup" }, 0);
  add({ hook_event_name: "UserPromptSubmit", prompt: "go" }, 0);
  if (!unnamed) add({ hook_event_name: "WorkstubTask", task: "Explained the failing deploy" }, 0);
  for (let m = 4; m < 29; m += 4) add({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" } }, m);
  add({ hook_event_name: "Stop" }, 29);
  add({ hook_event_name: "UserPromptSubmit", prompt: "more" }, 30);
  add({ hook_event_name: "WorkstubTask", task: "Add French invoices" }, 31);
  for (let m = 32; m < 60; m += 4) add({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" } }, m);
  add({ hook_event_name: "SessionEnd", reason: "exit" }, 60);
  recordPayloads("claude-code", items);
  return `claude-code-${id}`;
}

test("with task lines, only the stretch no task names is described, from what was said before the first task", async () => {
  const mixed = withTasks("mixed"), named = withTasks("named", { unnamed: false });
  const all = await undescribed({ now: NOW });
  assert.deepEqual(ids(all), [mixed], "a session its tasks name throughout has nothing to describe");
  assert.equal(all[0].hours, 0.5, "the unnamed stretch's hours, not the session's");
  const { sessions: [s] } = await toDescribe({ now: NOW });
  assert.match(s.chat, /Why does the deploy fail\?/);
  assert.doesNotMatch(s.chat, /French/, "the task's part of the chat is the task's");
  // A description written for a task's entry is the task's; one for the stretch describes it.
  write("adjustments.json", { [`${mixed}|2026-12-10|1`]: { description: "Added French invoices for Acme" } });
  assert.deepEqual(ids(await undescribed({ now: NOW + 31 * MIN })), [mixed]);
  write("adjustments.json", { [`${mixed}|2026-12-10`]: { description: "Explained the failing deploy" } });
  assert.deepEqual(ids(await undescribed({ now: NOW + 31 * MIN })), []);
  void named;
});

// A session over several days, one hour of work each day at 15:00 UTC (days: offsets from Dec 10),
// with each day's prompt in its transcript; ends unless open. last: minutes of the last day.
function overDays(id, days, { open = false, last = 60 } = {}) {
  const cwd = "/w/acme", path = join(dir, `${id}.jsonl`);
  writeFileSync(path, claudeLines(days.flatMap((d) => [you(d * 1440, `Day ${d} request`), agent(d * 1440 + 1, [{ type: "text", text: `Day ${d} done.` }])])));
  const items = [], add = (p, m) => { const ms = Date.parse(T(0)) + m * MIN; items.push({ ms, zone: offsetAt(ms), p: { session_id: id, cwd, transcript_path: path, ...p } }); };
  add({ hook_event_name: "SessionStart", source: "startup" }, days[0] * 1440);
  days.forEach((d, i) => {
    const len = i === days.length - 1 ? last : 60;
    add({ hook_event_name: "UserPromptSubmit", prompt: "go" }, d * 1440);
    for (let m = 4; m <= len; m += 4) add({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" } }, d * 1440 + m);
  });
  if (!open) add({ hook_event_name: "SessionEnd", reason: "exit" }, days.at(-1) * 1440 + last);
  recordPayloads("claude-code", items);
  return `claude-code-${id}`;
}
const summaries = async (id) => Object.fromEntries((await entriesIn(localBook(), { from: "2026-12-01", to: "2026-12-31" })).filter((e) => e.session === id).map((e) => [e.date, e.description]));

test("each day of a session is described on its own, with that day's chat", async () => {
  const id = overDays("long", [-1, 0]);
  const all = await undescribed({ now: NOW });
  assert.deepEqual(all.map((x) => [x.id, x.date, x.hours]), [[id, "2026-12-10", 1], [id, "2026-12-09", 1]]);
  assert.match(all[0].ref, /^s_[0-9a-f]{6}@2026-12-10$/);
  const { sessions: batch } = await toDescribe({ now: NOW });
  const day = (d) => batch.find((x) => x.date === d).chat;
  assert.match(day("2026-12-09"), /Day -1 request/);
  assert.doesNotMatch(day("2026-12-09"), /Day 0/);
  assert.match(day("2026-12-10"), /Day 0 request/);
  const r = saveDescriptions(parseDescriptions(`${all[1].ref} Fixed the deploy script\n${all[0].ref} Added French invoices\n`));
  assert.deepEqual(r.map((x) => x.status), ["saved", "saved"]);
  assert.deepEqual(await summaries(id), { "2026-12-09": "Fixed the deploy script", "2026-12-10": "Added French invoices" });
  assert.deepEqual(await undescribed({ now: NOW + 31 * MIN }), []);
  assert.equal(saveDescriptions(parseDescriptions(`${all[0].ref} Something else`))[0].status, "kept");
});

test("a session's summary describes the days it had when written, not the days after", async () => {
  overDays("old", [-1], { open: true });
  const s = sessions().find((x) => x.id === "claude-code-old");
  saveSummary(s, "Fixed the deploy script");
  const id = overDays("old", [0], { open: true }); // the same session, the next day
  assert.deepEqual(await summaries(id), { "2026-12-09": "Fixed the deploy script", "2026-12-10": "" });
  assert.deepEqual((await undescribed({ now: NOW })).map((x) => x.date), ["2026-12-10"]);
});

test("a running session's day is described once its last work that day is half an hour old, or the day is over", async () => {
  // Yesterday's work, and today's still going (its last event 2 minutes ago).
  overDays("live", [-1, 0], { open: true, last: Math.round((NOW - Date.parse(T(0))) / MIN) - 2 });
  assert.deepEqual((await undescribed({ now: NOW })).map((x) => x.date), ["2026-12-09"]);
  assert.deepEqual((await undescribed({ now: NOW + 31 * MIN })).map((x) => x.date), ["2026-12-10", "2026-12-09"]);
});

test("a description is one short client-facing line", () => {
  for (const ok of ["Fixed the deploy script's TLS check", "Moved CI/CD to the new runners", "Added French invoices (fr-CA)"]) assert.equal(descriptionProblem(ok), null, ok);
  for (const [bad, why] of [
    ["", /empty/],
    ["x".repeat(101), /100 characters/],
    ["716 tool calls across 48 files", /tool calls/],
    ["Fixed https://internal.example.com/deploy", /link/],
    ["Edited /home/dev/acme/src/deploy.sh", /path/],
    ["Fixed C:\\work\\acme\\deploy.ps1", /path/],
    ["Edited src/lib/deploy.ts", /path/],
    ["Continued s_1a2b3c", /session id/],
    ["Rotated key sk-live-4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c", /key/],
    ["Fixed it\nand more", /one line/],
  ]) assert.match(descriptionProblem(bad) || "", why, bad);
});

test("the due flag: written while a session can be described here, removed once none can", async () => {
  const a = session("a");
  session("gone", { transcript: false }); // no chat here: never makes it due
  assert.equal(await checkDue({ now: NOW }), 1);
  assert.ok(existsSync(dueFile()));
  saveDescriptions([{ ref: a, text: "Fixed the deploy script" }]);
  assert.equal(await checkDue({ now: NOW }), 0);
  assert.ok(!existsSync(dueFile()));
});

// --- A chat in short ----------------------------------------------------------------------------

const LONG = claudeLines([
  { type: "ai-title", aiTitle: "Fix the deploy TLS check" },
  you(0, "The deploy script fails its TLS check on the new host"),
  agent(1, [{ type: "text", text: "Looking at it." }]),
  agent(2, [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "cat /etc/hosts" } }]),
  agent(3, [{ type: "text", text: "Fixed: the script now trusts the new CA." }]),
  ...Array.from({ length: 60 }, (_, i) => [you(10 + i, `Middle request number ${i} ${"words ".repeat(40)}`), agent(10.5 + i, [{ type: "text", text: `Middle answer ${i} ${"more ".repeat(80)}` }])]).flat(),
  you(80, "Last: ship it"),
  agent(81, [{ type: "text", text: "Shipped and tagged." }]),
]);

test("a chat in short: the title, the user's messages and each turn's last reply, no tool calls, within the budget", () => {
  const short = briefChat(parseChat(claudeLines([you(0, "Fix the totals"), agent(1, [{ type: "text", text: "Looking." }]), agent(2, [{ type: "tool_use", id: "t", name: "Bash", input: { command: "npm test" } }]), agent(3, [{ type: "text", text: "Fixed the totals." }])])));
  assert.equal(short, "you: Fix the totals\nagent: Fixed the totals.");

  const text = briefChat(parseChat(LONG));
  assert.ok(text.length <= BUDGET, `${text.length} characters`);
  const lines = text.split("\n");
  assert.equal(lines[0], "title: Fix the deploy TLS check");
  assert.equal(lines[1], "you: The deploy script fails its TLS check on the new host");
  assert.equal(lines[2], "agent: Fixed: the script now trusts the new CA.");
  assert.match(text, /\(\d+ turns left out\)/);
  assert.deepEqual(lines.slice(-2), ["you: Last: ship it", "agent: Shipped and tagged."]);
  assert.doesNotMatch(text, /hosts|Bash|Looking at it/);
  for (const budget of [200, 500, 3000]) assert.ok(briefChat(parseChat(LONG), { budget }).length <= budget, `budget ${budget}`);
  assert.equal(briefChat(parseChat("")), "");
});
