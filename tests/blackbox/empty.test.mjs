// A session where nobody asked anything (no prompt, no tool call: opened and closed) isn't work:
// it stays in this computer's record (the proof chain) but is never sent, listed or described.
// Any prompt makes it work, even a short discussion with no tool call.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, signIn, startPlan, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

test("opened and closed: never sent or listed; a question with no tool call is work", async () => {
  const u = user(server);
  const cwd = u.work("acme");
  const t = server.now().getTime() - 3 * 3600e3;
  const at = (m) => t + m * 60e3;
  u.hookAt("claude-code", { session_id: "opened", cwd, hook_event_name: "SessionStart", source: "startup" }, at(0), "-0500");
  u.hookAt("claude-code", { session_id: "opened", cwd, hook_event_name: "SessionEnd", reason: "exit" }, at(1), "-0500");
  u.hookAt("claude-code", { session_id: "talk", cwd, hook_event_name: "SessionStart", source: "startup" }, at(10), "-0500");
  u.hookAt("claude-code", { session_id: "talk", cwd, hook_event_name: "UserPromptSubmit", prompt: "Which approach?" }, at(10), "-0500");
  u.hookAt("claude-code", { session_id: "talk", cwd, hook_event_name: "Stop" }, at(12), "-0500");
  u.hookAt("claude-code", { session_id: "talk", cwd, hook_event_name: "SessionEnd", reason: "exit" }, at(13), "-0500");
  await signIn(server, u, "empty@example.com");
  await startPlan(server, u);
  assert.equal(u.ws("sync").code, 0);
  const blobs = (await (await server.fake("/fake/blobs")).json()).map((b) => b.key);
  assert.ok(blobs.some((k) => k.endsWith("/claude-code-talk")), "a discussion is work");
  assert.ok(!blobs.some((k) => k.endsWith("/claude-code-opened")), "opened and closed stays here");
  const listed = u.ws("sessions").out;
  assert.match(listed, /talk|s_/);
  assert.doesNotMatch(listed, /opened/);
});
