// Two helper versions on one computer: open agent sessions keep the helper they started with, and
// every one syncs. Each keeps its own list of what it sent (an older one marks sessions its own
// way), so they never make each other send every session again.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { closeBrowser, signIn, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

test("an older helper rewriting its sent marks doesn't make this one send every session again", async () => {
  const u = user(server);
  const cwd = u.work("acme");
  const t = server.now().getTime() - 5 * 3600e3;
  for (const [i, id] of ["one", "two", "three"].entries()) {
    const at = (m) => t + i * 3600e3 + m * 60e3;
    u.hookAt("claude-code", { session_id: id, cwd, hook_event_name: "SessionStart", source: "startup" }, at(0), "-0500");
    u.hookAt("claude-code", { session_id: id, cwd, hook_event_name: "UserPromptSubmit", prompt: "Fix it" }, at(1), "-0500");
    u.hookAt("claude-code", { session_id: id, cwd, hook_event_name: "Stop" }, at(30), "-0500");
  }
  await signIn(server, u, "versions@example.com");
  u.ws("sync");
  // 0.6.16 marks each session its own way, in the shared sync.json, and saves it.
  const file = join(u.env.WORKSTUB_HOME, "sync.json");
  const state = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(Object.keys(state.sent).length, 3, "all three sent");
  state.sessions = Object.fromEntries(Object.keys(state.sent).map((k) => [k, "0.6.16-mark"]));
  writeFileSync(file, JSON.stringify(state));
  assert.doesNotMatch(u.ws("sync").out, /Sent \d+ session/, "nothing sent again");
});
