// workstub import: sessions from before Workstub was installed, rebuilt from the transcripts Claude
// Code and Codex keep, the way the hooks would have recorded them, and marked as imported.
// The fixtures are real transcripts (contents removed) next to what the live hooks recorded for
// the very same sessions (tests/fixtures/transcripts/*-live.jsonl).
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { spawn } from "node:child_process";
import { closeBrowser, page, startServer, signIn, startPlan, user } from "./harness.mjs";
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
  const live = liveFixture("claude-live.jsonl");
  // Same events in the same order: the failed `false` command is left out like PostToolUse does,
  // the subagent's Read is the session's, and the task notification counts as a prompt.
  assert.deepEqual(got.map(kept), live.map(kept));
  for (const [i, e] of got.entries()) {
    assert.ok(near(e.t, live[i].t, 1000), `${e.ev} at ${e.t}, live at ${live[i].t}`);
    assert.equal(e.src, "import", "every imported event says so");
    assert.equal(e.z, offsetAt(Date.parse(e.t)), "the computer's UTC offset at that time");
  }
  assert.equal(got[0].transcript, join(u.env.CLAUDE_CONFIG_DIR, "projects/-home-dev-acme", `${CLAUDE_ID}.jsonl`));
  assert.equal(u.ws("verify").code, 0);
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
  // rollout doesn't tell a resume from the next prompt, so the import has one start and one end.
  const live = liveFixture("codex-live.jsonl").filter((e, i, all) => !(e.ev === "end" && i < all.length - 1) && !(e.ev === "start" && e.source === "resume"));
  assert.deepEqual(got.map(kept), live.map(kept));
  for (const [i, e] of got.entries()) assert.ok(near(e.t, live[i].t, 1000), `${e.ev} at ${e.t}, live at ${live[i].t}`);
  assert.ok(got.every((e) => e.src === "import"));
  assert.equal(u.ws("verify").code, 0);
});

test("imported work has the same hours and documents as work recorded live, and keeps nothing more", () => {
  const live = user(), imported = user();
  // Yesterday at 10:00: 40 minutes of work, a 25-minute pause, then 30 more.
  const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(10, 0, 0, 0);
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
  age(imported.env.CLAUDE_CONFIG_DIR);
  assert.match(imported.ws("import").out, /Imported 1 session/);

  for (const u of [live, imported]) { assert.equal(u.ws("setup", "--name", "Lena Ortiz").code, 0); assert.equal(u.ws("client", "add", "shop", "--rate", "100").code, 0); assert.equal(u.ws("assign", `claude-code-${session.id}`, "shop").code, 0); }
  const day = d.toLocaleDateString("en-CA");
  const entries = (u) => json(u.ws("entries", "--from", day, "--to", day, "--json")).entries.map(({ key, recorded, hours, description, client, date, short }) => ({ key, recorded, hours, description, client, date, short }));
  assert.deepEqual(entries(imported), entries(live));
  assert.equal(entries(live)[0].hours, 1.25); // 42 + 30 minutes, to the quarter hour
  const hours = (u) => { const h = json(u.ws("hours", "shop", "--period", day, "--json")); return [h.billable, h.amount]; };
  assert.deepEqual(hours(imported), hours(live));
  // The documents are made from the same entries, the same way.
  for (const u of [live, imported]) { const m = u.ws("make", "shop", "all", "--period", day); assert.equal(m.code, 0, m.out); }
  const files = (u) => readdirSync(join(u.out, "shop"), { recursive: true }).filter((f) => /\.(pdf|xlsx)$/.test(f)).sort();
  assert.deepEqual(files(imported), files(live));

  const raw = records(imported).map((f) => readFileSync(f, "utf8")).join("");
  for (const leak of ["hunter2", "fix checkout", secret, "SECRET CONTENT", "customer list", "old_string"]) assert.ok(!raw.includes(leak), "kept: " + leak);
  assert.match(raw, /cart\.ts/);
  assert.match(raw, /"cmd":\["npm test"\]/);
});

test("import shows as imported in log; running it again, or for sessions already recorded or still going, adds nothing", () => {
  const u = user();
  copyFixtures(u);
  // A session recorded live has the same id as its transcript: it is never imported over.
  const cwd = "/w/live";
  const steps = [{ at: Date.now() - 3 * 3600e3, prompt: "x" }, { at: Date.now() - 3 * 3600e3 + MIN, reply: true }];
  liveSession(u, "claude-code", { id: "live-1", cwd, steps }, offsetAt);
  claudeSession(u, { id: "live-1", cwd, steps });
  age(u.env.CLAUDE_CONFIG_DIR);
  // A session still being written (its transcript changed minutes ago) is left for later.
  claudeSession(u, { id: "now-1", cwd: "/w/now", steps: [{ at: Date.now() - 2 * MIN, prompt: "x" }] });

  const dry = u.ws("import", "--dry-run");
  assert.equal(dry.code, 0, dry.out);
  assert.match(dry.out, /Would import 2 sessions/);
  assert.match(dry.out, /1 already recorded/);
  assert.match(dry.out, /1 still in progress/);
  assert.equal(records(u).length, 1, "a dry run writes nothing");

  const first = u.ws("import");
  assert.match(first.out, /Imported 2 sessions \(claude-code 1, codex 1\)/);
  assert.match(first.out, /1 still in progress/);
  const again = u.ws("import");
  assert.match(again.out, /Nothing to import/);
  assert.match(again.out, /3 already recorded/);
  assert.equal(records(u).length, 3);

  const log = u.ws("log");
  assert.match(log.out, /imported/);
  const list = json(u.ws("log", "--json")).sessions;
  assert.deepEqual(list.map((s) => [s.agent, !!s.imported]).sort(), [["claude-code", false], ["claude-code", true], ["codex", true]]);
  assert.equal(u.ws("verify").code, 0);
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

test("after importing, it asks once per folder who the work is for", () => {
  const u = user();
  const t = Date.now() - 5 * 3600e3;
  const s = (id, cwd, m) => claudeSession(u, { id, cwd, steps: [{ at: t + m * MIN, prompt: "x" }, { at: t + (m + 20) * MIN, tool: "Edit", input: { file_path: cwd + "/a.ts" } }, { at: t + (m + 21) * MIN, reply: true }] });
  s("a-1", "/w/acme/site", 0); s("a-2", "/w/acme/site", 30); s("b-1", "/w/blog", 60);
  age(u.env.CLAUDE_CONFIG_DIR);
  assert.equal(u.ws("client", "add", "Northwind").code, 0);

  // Folders are asked in order; a new name adds the client, Enter leaves the folder unassigned.
  const r = u.typed(["Acme", ""], "import");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\/w\/acme\/site: 2 sessions/);
  assert.match(r.out, /Northwind/);
  assert.match(r.out, /Added client Acme/);
  const who = Object.fromEntries(json(u.ws("log", "--json")).sessions.map((x) => [x.id.replace("claude-code-", ""), x.client]));
  assert.deepEqual(who, { "a-1": "Acme", "a-2": "Acme", "b-1": null });
  // Later sessions in that folder follow, as with any choice.
  assert.match(u.ws("client").out, /Acme/);

  // Run again in a terminal, it asks about what is still unassigned, and nothing else.
  const again = u.typed(["Northwind"], "import");
  assert.doesNotMatch(again.out, /acme/);
  assert.match(again.out, /\/w\/blog: 1 session/);
  assert.equal(json(u.ws("log", "--json")).sessions.find((x) => x.id === "claude-code-b-1").client, "Northwind");
});

test("without a terminal (an agent running it), it leaves sessions unassigned, says how to choose, and shows no folder", () => {
  const u = user();
  const t = Date.now() - 5 * 3600e3;
  claudeSession(u, { id: "c-1", cwd: "/w/private-client", steps: [{ at: t, prompt: "x" }, { at: t + MIN, reply: true }] });
  age(u.env.CLAUDE_CONFIG_DIR);
  const r = u.ws("import");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /1 imported session in 1 folder isn't assigned/);
  assert.match(r.out, /workstub import/);
  assert.match(r.out, /workstub app/);
  assert.doesNotMatch(r.out, /private-client/);
  assert.equal(json(u.ws("log", "--json")).sessions[0].client, null);
});

test("setup mentions import once when the agents have past sessions", () => {
  const none = user();
  assert.doesNotMatch(none.ws("setup", "--name", "Lena").out, /import/);
  const u = user();
  copyFixtures(u);
  const first = u.ws("setup", "--name", "Lena");
  assert.match(first.out, /2 past sessions .*workstub import/);
  assert.doesNotMatch(u.ws("setup").out, /import/);
});

test("the app shows imported work as imported", async () => {
  const u = user();
  const t = Date.now() - 40 * MIN;
  claudeSession(u, { id: "app-1", cwd: "/w/app", steps: [{ at: t, prompt: "x" }, { at: t + 5 * MIN, tool: "Edit", input: { file_path: "/w/app/a.ts" } }, { at: t + 6 * MIN, reply: true }] });
  age(u.env.CLAUDE_CONFIG_DIR, Date.now() - 31 * MIN);
  u.record({ id: "live-2", cwd: u.work("live"), start: t, minutes: 20, files: ["b.ts"] });
  assert.match(u.ws("import").out, /Imported 1 session/);
  const proc = spawn("node", [new URL("../../bin/workstub.mjs", import.meta.url).pathname, "app", "--no-open"], { env: u.env, stdio: ["ignore", "pipe", "pipe"] });
  try {
    const url = await new Promise((resolve, reject) => {
      let log = "";
      const timer = setTimeout(() => reject(new Error("app didn't start:\n" + log)), 10_000);
      const read = (d) => { log += d; const m = /http:\/\/\S+/.exec(log); if (m) { clearTimeout(timer); resolve(m[0]); } };
      proc.stdout.on("data", read); proc.stderr.on("data", read);
    });
    const p = await page();
    await p.goto(url);
    // Both unassigned: they wait in "who is this for" first.
    await p.locator("#w-ask-rows tr").nth(1).waitFor();
    const tags = () => p.locator("#w-ask-rows tr, #w-rows tr").evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll(".desc .tag")].map((t) => t.textContent).join("|")));
    assert.deepEqual((await tags()).sort(), ["", "imported"]);
    // Assigned, it stays marked.
    assert.equal(u.ws("assign", "claude-code-app-1", "Acme").code, 0);
    await p.reload();
    await p.locator("#w-rows tr").first().waitFor();
    assert.ok((await p.locator("#w-rows tr .desc .tag").allTextContents()).includes("imported"));
    assert.deepEqual(await p.locator("#w-ask-rows tr .desc .tag").allTextContents(), [], "the live session isn't marked");
    assert.deepEqual(p.errors, []);
  } finally { proc.kill(); await closeBrowser(); }
});

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

test("Professional: imported sessions sync like any other, marked imported, without folders", async () => {
  const u = user(server);
  copyFixtures(u);
  assert.match((await signIn(server, u, "ines@example.com")).out, /Signed in/);
  await startPlan(server, u);
  assert.match(u.ws("import").out, /Imported 2 sessions/);
  const r = u.ws("sync");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Sent 2 sessions/);
  const store = JSON.stringify(await (await server.fake("/fake/store")).json());
  assert.match(store, /"imported":true/);
  for (const leak of ["/home/dev/acme", "hello.txt"]) assert.ok(!store.includes(leak), "readable on the server: " + leak);
  // The app's entries (the account's, signed in) show them as imported.
  const list = json(u.ws("entries", "--from", "2026-12-01", "--to", "2026-12-31", "--json")).entries;
  assert.equal(list.length, 2);
  assert.ok(list.every((e) => e.imported === true));
});
