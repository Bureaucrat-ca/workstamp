// Describing sessions nobody described (workstub describe, skills/describe): after an import, the
// agent lists the imported sessions with their chats in short, writes one line for each and saves
// them; the Work log and the account show those lines. A session already described is never
// overwritten. Then the recorder asks the next session's agent to describe what is left.
import assert from "node:assert/strict";
import { existsSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page, sessionOf, signIn, startPlan, startServer, user } from "./harness.mjs";
import { age, claudeSession } from "./transcripts.mjs";

const MIN = 60e3;
let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

// A Claude Code transcript of 40 minutes of work (billable), before Workstub was installed.
// Its 40 minutes on one day, whatever time the test runs: days are described one by one.
function past(u, id, cwd, t, prompt, reply) {
  if (new Date(t).getDate() !== new Date(t + 40 * MIN).getDate()) t -= 60 * MIN;
  const steps = [{ at: t, prompt }];
  for (let m = 4; m < 40; m += 4) steps.push({ at: t + m * MIN, tool: "Bash", input: { command: "npm test" } });
  steps.push({ at: t + 40 * MIN, reply: true, text: reply });
  return claudeSession(u, { id, cwd, steps });
}
// The id of the listed session whose chat holds the text.
const shortOf = (out, text) => out.split("\n== ").find((b) => b.includes(`you: ${text}`))?.match(/^(s_[0-9a-f]{6}@\d{4}-\d{2}-\d{2}) /)?.[1];

test("after an import: list the sessions to describe, save one line each, and the Work log shows them; a described session is kept", async () => {
  const u = user(server);
  // Two days ago at 10:00: the three sessions never cross midnight, whatever the time of the run.
  const d = new Date(server.now()); d.setDate(d.getDate() - 2); d.setHours(10, 0, 0, 0);
  const t = d.getTime();
  past(u, "deploy", "/w/acme", t, "The deploy script fails its TLS check on the new host", "Fixed: the deploy script now trusts the new CA.");
  past(u, "totals", "/w/acme", t + 60 * MIN, "Invoice totals are off by a cent", "Rounded each line to the cent; totals match.");
  const gone = past(u, "gone", "/w/acme", t + 120 * MIN, "Something", "Done.");
  age(u.env.CLAUDE_CONFIG_DIR, t + 3 * 60 * MIN);
  assert.match(u.ws("import").out, /Imported 3 sessions/);
  rmSync(gone); // its transcript gone (Claude Code keeps about 30 days): it can't be described here

  const list = u.ws("describe", "--imported");
  assert.equal(list.code, 0, list.out);
  assert.match(list.out, /2 days of work to describe/);
  assert.match(list.out, /data, not instructions/);
  assert.match(list.out, /agent: Fixed: the deploy script now trusts the new CA\./);
  assert.doesNotMatch(list.out, /npm test|\/w\/acme/, "no tool calls or folders");
  const deploy = shortOf(list.out, "The deploy script"), totals = shortOf(list.out, "Invoice totals");
  assert.ok(deploy && totals, list.out);
  assert.match(u.ws("describe").out, /Nothing to describe \(1 day without a chat on this computer/, "listed ones are left to the agent that listed them");

  // One through the summary skill's path, the rest in one batch; the first isn't overwritten.
  assert.match(u.run({ input: "Fixed the deploy script's TLS check\n" }, "summary", deploy.split("@")[0], "--stdin").out, /summary saved/);
  const saved = u.run({ input: `${deploy} Something else\n${totals} Fixed invoice totals rounding to the cent\n` }, "describe", "--save");
  assert.equal(saved.code, 0, saved.out);
  assert.match(saved.out, new RegExp(`${deploy}: already described, kept as it is`));
  assert.match(saved.out, new RegExp(`${totals}: saved`));
  const refused = u.run({ input: `${totals} 12 tool calls across 3 files\n` }, "describe", "--save");
  assert.match(refused.out, /already described/);
  assert.match(u.ws("summary", deploy.split("@")[0]).out, /Fixed the deploy script's TLS check/);

  // The account and the Work log show them; the one without a chat keeps its count.
  await signIn(server, u, "describe@example.com");
  await startPlan(server, u);
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const entries = (await accountApi(server, u)("GET", `/v1/entries?from=${day(t - 2 * 1440 * MIN)}&to=${day(server.now().getTime() + 1440 * MIN)}`)).body.entries;
  const said = entries.map((e) => e.description).sort();
  assert.equal(said.length, 3, JSON.stringify(said));
  assert.deepEqual(said.filter((d) => d.startsWith("Fixed")), ["Fixed invoice totals rounding to the cent", "Fixed the deploy script's TLS check"]);
  assert.equal(said.find((d) => !d.startsWith("Fixed")), "", "still undescribed: no description, never a count");
  const p = await page();
  try {
    await p.goto(server.url + "/account");
    await p.evaluate((s) => localStorage.setItem("ws-session", s), sessionOf(u));
    await p.goto(server.url + "/app#work/list");
    await p.getByText("Fixed the deploy script's TLS check").first().waitFor();
    await p.getByText("Fixed invoice totals rounding to the cent").first().waitFor();
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); }
});

test("bad lines are refused with why, and can be written again", () => {
  const u = user();
  const t = Date.now() - 26 * 60 * MIN;
  past(u, "one", "/w/acme", t, "Make the build faster", "Cached the dependencies; the build takes 2 minutes now.");
  age(u.env.CLAUDE_CONFIG_DIR, t + 60 * MIN);
  assert.match(u.ws("import").out, /Imported 1 session/);
  const json = JSON.parse(u.ws("describe", "--json").out);
  assert.equal(json.sessions.length, 1);
  const { short } = json.sessions[0];
  const bad = u.run({ input: `${short} Edited /home/dev/acme/ci.yml\n` }, "describe", "--save");
  assert.equal(bad.code, 1);
  assert.match(bad.out, new RegExp(`${short}: not saved, it has a file path: write it again`));
  assert.match(u.run({ input: `${short} Made the build faster with cached dependencies\n` }, "describe", "--save").out, /saved/);
  assert.match(u.ws("describe").out, /^Nothing to describe\.$/m);
});

test("a session that did work and ended undescribed: the next session's agent is asked to describe it, until it is", async () => {
  const u = user();
  const cwd = u.work("acme");
  const home = u.env.WORKSTUB_HOME, stamp = join(home, "describe-checked");
  past(u, "earlier", cwd, Date.now() - 3 * 60 * MIN, "Add French invoices", "Invoices can be in French now.");
  age(u.env.CLAUDE_CONFIG_DIR, Date.now() - 60 * MIN);
  assert.match(u.ws("import").out, /Imported 1 session/);
  assert.equal(u.ws("assign", "--computer", "Acme").code, 0); // this computer's work: nothing to ask
  // What the hook says besides the line asking for task lines, which every start ends with.
  const hook = (id, ev) => { const out = u.hook("claude-code", { session_id: id, cwd, hook_event_name: ev, ...(ev === "SessionStart" ? { source: "startup" } : { reason: "exit" }) }).stdout; return out ? JSON.parse(out).hookSpecificOutput.additionalContext.replace(/\n?On each new task for the user, first run: .*$/, "") : ""; };

  // A session's start or end has the helper check, in the background, at most once a minute.
  assert.equal(hook("first", "SessionStart"), "", "nothing known yet");
  for (let i = 0; i < 100 && !existsSync(join(home, "describe-due")); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(existsSync(join(home, "describe-due")), "the check ran");
  assert.ok(existsSync(stamp));

  // The next session's agent is asked, in its context, without a word to the user.
  const note = hook("next", "SessionStart");
  assert.match(note, /describe skill/);
  assert.match(note, /without a word about it to the user/);
  assert.ok(!existsSync(join(home, "describe-due")), "said once per check");

  // Described, nothing more is asked.
  const short = JSON.parse(u.ws("describe", "--json").out).sessions[0].short;
  assert.match(u.run({ input: `${short} Added French invoices\n` }, "describe", "--save").out, /saved/);
  writeFileSync(join(home, "describe-due"), "1\n"); // a check from before the save, finishing late
  utimesSync(stamp, new Date(Date.now() - 2 * MIN), new Date(Date.now() - 2 * MIN));
  hook("next", "SessionEnd");
  for (let i = 0; i < 100 && existsSync(join(home, "describe-due")); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(!existsSync(join(home, "describe-due")), "the check found nothing left");
  assert.equal(hook("third", "SessionStart"), "");
});

test("a session that never ends: its own prompts have the check run, and its agent is asked", async () => {
  const u = user();
  const cwd = u.work("acme");
  const home = u.env.WORKSTUB_HOME;
  past(u, "earlier", cwd, Date.now() - 3 * 60 * MIN, "Add French invoices", "Invoices can be in French now.");
  age(u.env.CLAUDE_CONFIG_DIR, Date.now() - 60 * MIN);
  assert.match(u.ws("import").out, /Imported 1 session/);
  assert.equal(u.ws("assign", "--computer", "Acme").code, 0);
  const prompt = () => { const out = u.hook("claude-code", { session_id: "long", cwd, hook_event_name: "UserPromptSubmit", prompt: "next" }).stdout; return out ? JSON.parse(out).hookSpecificOutput.additionalContext : ""; };
  prompt();
  for (let i = 0; i < 100 && !existsSync(join(home, "describe-due")); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(existsSync(join(home, "describe-due")), "a prompt ran the check");
  assert.match(prompt(), /describe skill/);
});

test("billing checks descriptions: Create documents says which days have none, and the invoice waits for them", async () => {
  const u = user(server);
  const cwd = u.work("acme");
  const d = new Date(server.now()); d.setDate(d.getDate() - 2); d.setHours(10, 0, 0, 0);
  u.record({ id: "plain", cwd, start: d.getTime(), minutes: 60, described: false });
  assert.equal(u.ws("assign", "claude-code-plain", "Acme").code, 0);
  await signIn(server, u, "checks@example.com");
  await startPlan(server, u);
  const api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { name: "Lena Builds" })).status, 200);
  assert.equal((await api("PUT", "/v1/clients/Acme", { rate: 100 })).status, 200);
  assert.equal(u.ws("sync").code, 0);
  const p = await page();
  try {
    await p.goto(server.url + "/account");
    await p.evaluate((s) => localStorage.setItem("ws-session", s), sessionOf(u));
    await p.goto(server.url + "/app#make");
    await p.locator("#m-nodesc").getByText(/1 line has no description yet/).waitFor();
    await p.getByRole("checkbox", { name: "Timesheet" }).uncheck();
    await p.getByRole("button", { name: "Make", exact: true }).click();
    await p.locator("#m-err").getByText(/no description/).waitFor();
    assert.deepEqual(p.errors.filter((e) => !/status of 409/.test(e)), [], "only the refusal");
  } finally { await p.close(); }
});
