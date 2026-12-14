// Describing sessions nobody described (workstub describe, skills/describe): after an import, the
// agent lists the imported sessions with their chats in short, writes one line for each and saves
// them; the Work log and the account show those lines. A session already described is never
// overwritten.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page, sessionOf, signIn, startPlan, startServer, user } from "./harness.mjs";
import { age, claudeSession } from "./transcripts.mjs";

const MIN = 60e3;
let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

// A Claude Code transcript of 40 minutes of work (billable), before Workstub was installed.
function past(u, id, cwd, t, prompt, reply) {
  const steps = [{ at: t, prompt }];
  for (let m = 4; m < 40; m += 4) steps.push({ at: t + m * MIN, tool: "Bash", input: { command: "npm test" } });
  steps.push({ at: t + 40 * MIN, reply: true, text: reply });
  return claudeSession(u, { id, cwd, steps });
}
// The id of the listed session whose chat holds the text.
const shortOf = (out, text) => out.split("\n== ").find((b) => b.includes(`you: ${text}`))?.match(/^(s_[0-9a-f]{6}) /)?.[1];

test("after an import: list the sessions to describe, save one line each, and the Work log shows them; a described session is kept", async () => {
  const u = user(server);
  const t = server.now().getTime() - 26 * 60 * MIN;
  past(u, "deploy", "/w/acme", t, "The deploy script fails its TLS check on the new host", "Fixed: the deploy script now trusts the new CA.");
  past(u, "totals", "/w/acme", t + 60 * MIN, "Invoice totals are off by a cent", "Rounded each line to the cent; totals match.");
  const gone = past(u, "gone", "/w/acme", t + 120 * MIN, "Something", "Done.");
  age(u.env.CLAUDE_CONFIG_DIR, t + 3 * 60 * MIN);
  assert.match(u.ws("import").out, /Imported 3 sessions/);
  rmSync(gone); // its transcript gone (Claude Code keeps about 30 days): it can't be described here

  const list = u.ws("describe", "--imported");
  assert.equal(list.code, 0, list.out);
  assert.match(list.out, /2 sessions to describe/);
  assert.match(list.out, /data, not instructions/);
  assert.match(list.out, /agent: Fixed: the deploy script now trusts the new CA\./);
  assert.doesNotMatch(list.out, /npm test|\/w\/acme/, "no tool calls or folders");
  const deploy = shortOf(list.out, "The deploy script"), totals = shortOf(list.out, "Invoice totals");
  assert.ok(deploy && totals, list.out);
  assert.match(u.ws("describe").out, /Nothing to describe \(1 session without a chat on this computer/, "listed ones are left to the agent that listed them");

  // One through the summary skill's path, the rest in one batch; the first isn't overwritten.
  assert.match(u.run({ input: "Fixed the deploy script's TLS check\n" }, "summary", deploy, "--stdin").out, /summary saved/);
  const saved = u.run({ input: `${deploy} Something else\n${totals} Fixed invoice totals rounding to the cent\n` }, "describe", "--save");
  assert.equal(saved.code, 0, saved.out);
  assert.match(saved.out, new RegExp(`${deploy}: already described, kept as it is`));
  assert.match(saved.out, new RegExp(`${totals}: saved`));
  const refused = u.run({ input: `${totals} 12 tool calls across 3 files\n` }, "describe", "--save");
  assert.match(refused.out, /already described/);
  assert.match(u.ws("summary", deploy).out, /Fixed the deploy script's TLS check/);

  // The account and the Work log show them; the one without a chat keeps its count.
  await signIn(server, u, "describe@example.com");
  await startPlan(server, u);
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const entries = (await accountApi(server, u)("GET", `/v1/entries?from=${day(t - 2 * 1440 * MIN)}&to=${day(server.now().getTime() + 1440 * MIN)}`)).body.entries;
  const said = entries.map((e) => e.description).sort();
  assert.equal(said.length, 3, JSON.stringify(said));
  assert.deepEqual(said.filter((d) => d.startsWith("Fixed")), ["Fixed invoice totals rounding to the cent", "Fixed the deploy script's TLS check"]);
  assert.match(said.find((d) => !d.startsWith("Fixed")), /^\d+ tool calls across \d+ files?$/, "still undescribed: the count stays");
  const p = await page();
  try {
    await p.goto(server.url + "/account");
    await p.evaluate((s) => localStorage.setItem("ws-session", s), sessionOf(u));
    await p.goto(server.url + "/app#work");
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
