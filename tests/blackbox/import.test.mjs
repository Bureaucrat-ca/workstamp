// workstub import: sessions from before Workstub was installed, rebuilt from the transcripts Claude
// Code and Codex keep, the way the hooks would have recorded them, and marked as imported.
// The fixtures are real transcripts (contents removed) next to what the live hooks recorded for
// the very same sessions (tests/fixtures/transcripts/*-live.jsonl).
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page, sessionOf, startServer, signIn, startPlan, user } from "./harness.mjs";
import { FIXTURES, age, claudeSession, copyFixtures, liveSession } from "./transcripts.mjs";
import { offsetAt } from "../sample.mjs";

const CLAUDE_ID = "a7f00dfe-69be-4778-b366-dc1fd810209b";
const CODEX_ID = "01a2716e-b778-7c80-a6c3-2b88511cd12f";
const MIN = 60e3;

const records = (u) => {
  const dir = join(u.env.WORKSTUB_HOME, "records");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((m) => readdirSync(join(dir, m)).filter((f) => f.endsWith(".jsonl")).map((f) => join(dir, m, f)));
};
const events = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const recordOf = (u, name) => events(records(u).find((f) => f.endsWith(name)));
const liveFixture = (name) => readFileSync(join(FIXTURES, name), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const json = (r) => { assert.equal(r.code, 0, r.out); return JSON.parse(r.out); };
const intact = (u) => { const r = json(u.ws("status", "--json")).recording; return r.broken === 0 && r.intact === r.sessions; };
const importedIn = (u) => records(u).filter((f) => events(f).some((e) => e.src === "import")).length;

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

// What the hooks keep, without the parts only a live recording can have: its exact times, the
// agent's own end reason and where the transcript was then.
const kept = ({ prev, h, t, z, src, reason, transcript, ...e }) => e;
const near = (a, b, ms) => Math.abs(Date.parse(a) - Date.parse(b)) <= ms;

test("a Claude Code transcript gives the events the live hooks recorded for the same session", () => {
  const u = user();
  copyFixtures(u);
  const r = u.ws("import", "--agent", "claude-code");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Imported 1 session/);

  const got = recordOf(u, `claude-code-${CLAUDE_ID}.jsonl`);
  // A transcript can't tell whether or how a session ended: the import has no end.
  const live = liveFixture("claude-live.jsonl").filter((e) => e.ev !== "end");
  // Same events in the same order: the failed `false` command is left out like PostToolUse does,
  // the subagent's Read is the session's, and the task notification counts as a prompt.
  assert.deepEqual(got.map(kept), live.map(kept));
  for (const [i, e] of got.entries()) {
    assert.ok(near(e.t, live[i].t, 1000), `${e.ev} at ${e.t}, live at ${live[i].t}`);
    assert.equal(e.src, "import", "every imported event says so");
    assert.equal(e.z, offsetAt(Date.parse(e.t)), "the computer's UTC offset at that time");
  }
  assert.equal(got[0].transcript, join(u.env.CLAUDE_CONFIG_DIR, "projects/-home-dev-acme", `${CLAUDE_ID}.jsonl`));
  assert.ok(intact(u));
});

test("a Codex rollout gives the events the live hooks recorded for the same session", () => {
  const u = user();
  copyFixtures(u);
  const r = u.ws("import", "--agent", "codex");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Imported 1 session/);
  const got = recordOf(u, `codex-${CODEX_ID}.jsonl`);
  // Recorded live before record.awk kept apply_patch's files instead of its lines: its two
  // apply_patch events are as the recorder keeps them now (tests/recorder.test.mjs).
  // The session was resumed (codex exec resume): live, that ended it and started it again. A
  // rollout doesn't tell a resume from the next prompt, or whether the session ended, so the import
  // has one start and no end.
  const live = liveFixture("codex-live.jsonl").filter((e) => e.ev !== "end" && !(e.ev === "start" && e.source === "resume"));
  assert.deepEqual(got.map(kept), live.map(kept));
  for (const [i, e] of got.entries()) assert.ok(near(e.t, live[i].t, 1000), `${e.ev} at ${e.t}, live at ${live[i].t}`);
  assert.ok(got.every((e) => e.src === "import"));
  assert.ok(intact(u));
});

test("imported work has the same hours and documents as work recorded live, and keeps nothing more", async () => {
  const live = user(server), imported = user(server);
  // Yesterday at 10:00: 40 minutes of work, a 25-minute pause, then 30 more.
  const d = new Date(server.now()); d.setDate(d.getDate() - 1); d.setHours(10, 0, 0, 0);
  const t0 = d.getTime(), at = (m) => t0 + m * MIN;
  const secret = "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc";
  const steps = [{ at: at(0), prompt: "fix checkout, my password is hunter2" }];
  for (let m = 3; m <= 40; m += 3) steps.push(m % 2 ? { at: at(m), tool: "Edit", input: { file_path: "/w/shop/src/cart.ts", old_string: "a", new_string: "SECRET CONTENT" } } : { at: at(m), tool: "Bash", input: { command: `STRIPE_KEY=${secret} npm test` }, output: "customer list" });
  steps.push({ at: at(41), tool: "Bash", input: { command: "false" }, error: true });
  steps.push({ at: at(42), reply: true });
  steps.push({ at: at(67), prompt: "now the totals" });
  for (let m = 70; m <= 95; m += 5) steps.push({ at: at(m), tool: "MultiEdit", input: { file_path: "/w/shop/src/total.ts", edits: [{ old_string: "x", new_string: "y" }] } });
  steps.push({ at: at(97), reply: true });
  const session = { id: "5e1f0c2a-1111-4222-8333-944455556666", cwd: "/w/shop", steps };
  liveSession(live, "claude-code", session, offsetAt);
  claudeSession(imported, session);
  age(imported.env.CLAUDE_CONFIG_DIR, at(100));
  assert.match(imported.ws("import").out, /Imported 1 session/);

  // Both on accounts of their own, the same client and rate: the same entries and documents.
  const day = d.toLocaleDateString("en-CA");
  const books = [];
  for (const [i, u] of [live, imported].entries()) {
    assert.equal(u.ws("assign", `claude-code-${session.id}`, "shop").code, 0);
    await signIn(server, u, `same-${i}@example.com`);
    const api = accountApi(server, u);
    await api("PATCH", "/v1/settings", { name: "Lena Ortiz" });
    await api("PUT", "/v1/clients/shop", { rate: 100 });
    const entries = (await api("GET", `/v1/entries?from=${day}&to=${day}`)).body.entries.map(({ recorded, hours, description, client, date, short }) => ({ recorded, hours, description, client, date, short }));
    const preview = (await api("POST", "/v1/documents", { client: "shop", from: day, to: day, preview: true })).body;
    books.push({ entries, preview: { hours: preview.hours, subtotal: preview.subtotal } });
  }
  assert.deepEqual(books[1], books[0]);
  assert.equal(books[0].entries[0].hours, 1.25); // 42 + 30 minutes, to the quarter hour
  assert.equal(books[0].preview.subtotal, 125);

  const raw = records(imported).map((f) => readFileSync(f, "utf8")).join("");
  for (const leak of ["hunter2", "fix checkout", secret, "SECRET CONTENT", "customer list", "old_string"]) assert.ok(!raw.includes(leak), "kept: " + leak);
  assert.match(raw, /cart\.ts/);
  assert.match(raw, /"cmd":\["npm test"\]/);
});

test("imported sessions are marked imported, still going or not; running it again, or for sessions already recorded, adds nothing", () => {
  const u = user();
  copyFixtures(u);
  // A session recorded live has the same id as its transcript: it is never imported over.
  const cwd = "/w/live";
  const steps = [{ at: Date.now() - 3 * 3600e3, prompt: "x" }, { at: Date.now() - 3 * 3600e3 + MIN, reply: true }];
  liveSession(u, "claude-code", { id: "live-1", cwd, steps }, offsetAt);
  claudeSession(u, { id: "live-1", cwd, steps });
  age(u.env.CLAUDE_CONFIG_DIR);
  // A session still being written (its transcript changed minutes ago): what it has so far.
  claudeSession(u, { id: "now-1", cwd: "/w/now", steps: [{ at: Date.now() - 2 * MIN, prompt: "x" }] });

  const dry = u.ws("import", "--dry-run");
  assert.equal(dry.code, 0, dry.out);
  assert.match(dry.out, /Would import 3 sessions/);
  assert.match(dry.out, /1 already recorded/);
  assert.equal(records(u).length, 1, "a dry run writes nothing");

  const first = u.ws("import");
  assert.match(first.out, /Imported 3 sessions \(claude-code 2, codex 1\)/);
  const again = u.ws("import");
  assert.match(again.out, /Nothing to import/);
  assert.match(again.out, /4 already recorded/);
  assert.equal(records(u).length, 4);

  assert.equal(importedIn(u), 3, "the live one isn't marked");
  assert.ok(intact(u));
});

test("--since and --agent choose which sessions come in", () => {
  const u = user();
  copyFixtures(u);
  const old = Date.parse("2026-11-02T15:00:00Z");
  claudeSession(u, { id: "old-1", cwd: "/w/old", steps: [{ at: old, prompt: "x" }, { at: old + 5 * MIN, reply: true }] });
  age(u.env.CLAUDE_CONFIG_DIR);
  const r = u.ws("import", "--since", "2026-12-01", "--agent", "claude-code");
  assert.match(r.out, /Imported 1 session /);
  assert.match(r.out, /1 before 2026-12-01/);
  assert.equal(records(u).length, 1);
  assert.ok(records(u)[0].endsWith(`claude-code-${CLAUDE_ID}.jsonl`));
  assert.equal(u.ws("import", "--agent", "cursor").code, 1);
  assert.equal(u.ws("import", "--since", "last tuesday").code, 1);
});

test("a transcript it can't read is named and skipped; the rest come in", () => {
  const u = user();
  copyFixtures(u);
  const dir = join(u.env.CLAUDE_CONFIG_DIR, "projects", "-w-broken");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "0b0b0b0b-0000-4000-8000-000000000000.jsonl"), "not json\n{\"half\":\n");
  age(u.env.CLAUDE_CONFIG_DIR);
  const r = u.ws("import");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Imported 2 sessions/);
  assert.match(r.out, /Couldn't read 1 transcript/);
});

test("after importing it says how many are unassigned and to ask the agent, and shows no folder", () => {
  const u = user();
  const t = Date.now() - 5 * 3600e3;
  const s = (id, cwd, m) => claudeSession(u, { id, cwd, steps: [{ at: t + m * MIN, prompt: "x" }, { at: t + (m + 20) * MIN, tool: "Edit", input: { file_path: cwd + "/a.ts" } }, { at: t + (m + 21) * MIN, reply: true }] });
  s("a-1", "/w/private-client", 0); s("a-2", "/w/private-client", 30); s("b-1", "/w/blog", 60);
  age(u.env.CLAUDE_CONFIG_DIR);
  const r = u.ws("import");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /3 imported sessions aren't assigned to a client yet: ask your agent who they are for/);
  assert.doesNotMatch(r.out, /private-client/);
  assert.equal(json(u.ws("status", "--json")).recording.unassigned, 3);
  // The agent assigns one: only that one, folders play no part.
  assert.match(u.ws("assign", "claude-code-a-1", "Acme").out, /: Acme$/m);
  assert.equal(json(u.ws("status", "--json")).recording.unassigned, 2);
  // One answer for the computer covers the rest.
  assert.match(u.ws("assign", "--computer", "Acme").out, /This computer: Acme$/m);
  assert.equal(json(u.ws("status", "--json")).recording.unassigned, 0);
});

test("the helper mentions import once when the agents have past sessions", () => {
  const none = user();
  assert.doesNotMatch(none.ws("status").out, /import/);
  const u = user();
  copyFixtures(u);
  const first = u.ws("status");
  assert.match(first.out, /2 past sessions .*workstub import/);
  assert.doesNotMatch(u.ws("status").out, /import/);
});



test("imported sessions sync like any other, marked imported, without folders", async () => {
  const u = user(server);
  copyFixtures(u);
  assert.match((await signIn(server, u, "ines@example.com")).out, /Signed in/);
  const r = u.ws("import");
  assert.match(r.out, /Imported 2 sessions/);
  assert.match(r.out, /Sent 2 sessions to your account/, "signed in, importing syncs them");
  const store = JSON.stringify(await (await server.fake("/fake/store")).json());
  assert.match(store, /"imported":true/);
  for (const leak of ["/home/dev/acme", "hello.txt"]) assert.ok(!store.includes(leak), "readable on the server: " + leak);
  // The app's entries (the account's, signed in) show them as imported.
  const list = (await accountApi(server, u)("GET", "/v1/entries?from=2026-12-01&to=2026-12-31")).body.entries;
  assert.equal(list.length, 2);
  assert.ok(list.every((e) => e.imported === true));
});

test("the app shows imported work as imported", async () => {
  const u = user(server);
  const t = server.now().getTime() - 40 * MIN;
  claudeSession(u, { id: "app-1", cwd: "/w/app", steps: [{ at: t, prompt: "x" }, { at: t + 5 * MIN, tool: "Edit", input: { file_path: "/w/app/a.ts" } }, { at: t + 6 * MIN, reply: true }] });
  age(u.env.CLAUDE_CONFIG_DIR, t + 9 * MIN);
  u.record({ id: "live-2", cwd: u.work("live"), start: t, minutes: 20, files: ["b.ts"] });
  assert.match(u.ws("import").out, /Imported 1 session/);
  await signIn(server, u, "app@example.com");
  await startPlan(server, u); // the hosted app is Professional's
  const p = await page();
  try {
    await p.goto(server.url + "/account");
    await p.evaluate((s) => localStorage.setItem("ws-session", s), sessionOf(u));
    await p.goto(server.url + "/app#work");
    // Both unassigned: they wait in "who is this for" first.
    await p.locator("#w-ask-rows tr").nth(1).waitFor();
    const tags = () => p.locator("#w-ask-rows tr, #w-rows tr").evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll(".tags .badge")].map((t) => t.textContent).join("|")));
    assert.deepEqual((await tags()).sort(), ["", "imported"]);
    // Assigned, it stays marked.
    assert.equal(u.ws("assign", "claude-code-app-1", "Acme").code, 0);
    assert.equal(u.ws("sync").code, 0);
    await p.reload();
    // Six minutes bill as 0.00 h: shown on asking, at the end of the list.
    await p.click("#w-notime:text('Show 1 with no time')");
    await p.locator("#w-rows tr").first().waitFor();
    assert.ok((await p.locator("#w-rows tr .c-src").allTextContents()).includes("Imported"));
    assert.deepEqual(await p.locator("#w-ask-rows tr .tags .badge").allTextContents(), [], "the live session isn't marked");
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); }
});

// The recorder's hooks never ran in one session (the plugin came during it, or an update left it
// pointing at a folder that's gone): the next hook to run anywhere on the computer catches it up
// in the background, from its transcript, with nobody asking.
test("a session the hooks missed is caught up by itself at the next session's stop", async () => {
  const u = user();
  delete u.env.WORKSTUB_NO_CATCHUP;
  const at = Date.now() - 3 * 3600e3;
  claudeSession(u, { id: "missed-1", cwd: "/w/missed", steps: [{ at, prompt: "x" }, { at: at + MIN, tool: "Read", input: { file_path: "/w/missed/a.ts" } }, { at: at + 2 * MIN, reply: true }] });
  age(u.env.CLAUDE_CONFIG_DIR);
  assert.equal(records(u).length, 0);
  // Another session, recorded live, stops: the hook starts the catch-up and doesn't wait for it.
  u.hookAt("claude-code", { session_id: "other-1", cwd: "/w/other", hook_event_name: "Stop" }, Date.now(), offsetAt(Date.now()));
  const missed = () => records(u).find((f) => f.endsWith("claude-code-missed-1.jsonl"));
  for (let i = 0; i < 120 && !missed(); i++) await new Promise((ok) => setTimeout(ok, 250));
  assert.ok(missed(), "caught up");
  const events = readFileSync(missed(), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(events.map((e) => e.ev), ["start", "prompt", "tool", "stop"]);
  assert.ok(events.every((e) => e.src === "import"));
  assert.ok(intact(u));
});
