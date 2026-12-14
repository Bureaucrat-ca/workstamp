// A session that did nothing (no tool call, under 7.5 minutes, so 0 h once rounded) isn't work:
// it stays in this computer's record (the proof chain) but is never sent to the account, listed,
// or imported. A session that later does something is sent then.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, signIn, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

test("an empty session is never sent or listed; once it does work, it is", async () => {
  const u = user(server);
  const dir = u.work("acme");
  u.session("claude-code", "nothing", dir, []);
  u.record({ id: "real", cwd: dir, start: server.now().getTime() - 3600e3, minutes: 30, files: ["a.ts"] });
  await signIn(server, u, "empty@example.com");
  const synced = u.ws("sync");
  assert.equal(synced.code, 0, synced.out);
  const blobs = async () => (await (await server.fake("/fake/blobs")).json()).map((b) => b.key);
  assert.ok((await blobs()).some((k) => k.endsWith("/claude-code-real")));
  assert.ok(!(await blobs()).some((k) => k.endsWith("/claude-code-nothing")), "the empty one stays here");
  assert.doesNotMatch(u.ws("sessions").out, /nothing/);
  // It did something after all: a tool call makes it work, sent on the next sync.
  u.hook("claude-code", { session_id: "nothing", cwd: dir, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "b.ts" } });
  assert.equal(u.ws("sync").code, 0);
  assert.ok((await blobs()).some((k) => k.endsWith("/claude-code-nothing")));
});
