// Keeping chats (opt-in, Professional): each session's agent transcript is encrypted on the
// computer with the record key and kept next to its record. Off by default; turning it off stops
// uploads, and uploaded chats can be deleted.
import assert from "node:assert/strict";
import { createDecipheriv, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { after, before, test } from "node:test";
import { accountApi, sessionOf, signIn, startPlan, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const sha = (s) => createHash("sha256").update(s).digest("hex");
const blobs = async () => (await server.fake("/fake/blobs")).json();
const decrypt = (key, blob) => { const d = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12)); d.setAuthTag(blob.subarray(12, 28)); return Buffer.concat([d.update(blob.subarray(28)), d.final()]); };

test("chats are kept only once turned on, encrypted with the record key; off stops uploads, and they can be deleted", async () => {
  const email = "kim@example.com", h = sha(email);
  const u = user(server);
  const cwd = u.work("acme");
  const chat = join(u.dir, "chat.jsonl");
  writeFileSync(chat, JSON.stringify({ type: "user", message: "the client's secret roadmap" }) + "\n");
  u.session("claude-code", "c1", cwd, ["a.ts"]);
  // The hook payload names the transcript (Claude Code and Codex both send transcript_path).
  u.hook("claude-code", { session_id: "c2", cwd, transcript_path: chat, hook_event_name: "SessionStart", source: "startup" });
  u.hook("claude-code", { session_id: "c2", cwd, transcript_path: chat, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "b.ts" } });
  u.hook("claude-code", { session_id: "c2", cwd, transcript_path: chat, hook_event_name: "SessionEnd", reason: "exit" });
  await signIn(server, u, email);
  await startPlan(server, u);
  const chats = async () => (await blobs()).filter((b) => b.key.startsWith(`records/${h}/chats/`));

  // Off by default: only records go (sent when signing in).
  assert.match(u.ws("sync").out, /up to date/);
  assert.deepEqual(await chats(), []);
  const plan = () => sessionOf(u);
  assert.equal((await server.api("GET", "/v1/settings", null, plan())).body.keepChats, undefined);

  // On: the next sync sends the chat of the session that has one, unreadable to the server.
  // (The agent turns it on through the account's settings; the computer learns it on sync.)
  const api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  assert.equal((await server.api("GET", "/v1/settings", null, plan())).body.keepChats, true);
  u.ws("sync");
  let kept = await chats();
  assert.deepEqual(kept.map((b) => b.key), [`records/${h}/chats/claude-code-c2`]);
  const bytes = Buffer.from(kept[0].data, "base64");
  assert.ok(!bytes.includes("roadmap"));
  const key = Buffer.from(JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "keys.json"), "utf8")).record, "base64");
  assert.equal(gunzipSync(decrypt(key, bytes)).toString(), readFileSync(chat, "utf8"));
  assert.match(u.ws("sync").out, /up to date/, "an unchanged chat isn't sent again");

  // A chat that grows is sent again; one over 20 MB is skipped with a note.
  writeFileSync(chat, readFileSync(chat, "utf8") + JSON.stringify({ type: "assistant", message: "done" }) + "\n");
  u.ws("sync");
  assert.match(gunzipSync(decrypt(key, Buffer.from((await chats())[0].data, "base64"))).toString(), /done/);
  writeFileSync(chat, "x".repeat(21 * 1024 * 1024));
  assert.match(u.ws("sync").out, /chat not kept: over 20 MB/);

  // Your data lists them like records.
  const session = sessionOf(u);
  const exported = (await server.api("GET", "/api/account/export", null, session)).body;
  assert.deepEqual(exported.chats.items.map((c) => c.session), ["claude-code-c2"]);
  assert.deepEqual(exported.records.items.map((r) => r.session).sort(), ["claude-code-c1", "claude-code-c2"]);

  // Off stops uploads; deleting them removes the uploaded ones, records stay.
  writeFileSync(chat, "{}\n");
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: false })).status, 200);
  const del = await server.api("DELETE", "/api/sync/chats", null, session);
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.deepEqual(await chats(), []);
  u.ws("sync");
  assert.deepEqual(await chats(), [], "nothing sent once off");
  assert.equal((await blobs()).filter((b) => b.key.startsWith(`records/${h}/`)).length, 2);

  // Deleting the account removes chats with everything else under the account's records.
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  writeFileSync(chat, "{\"a\":1}\n");
  u.ws("sync");
  assert.equal((await chats()).length, 1);
  assert.equal((await server.api("POST", "/api/account/delete", { confirm: email }, session)).status, 200);
  assert.deepEqual((await blobs()).filter((b) => b.key.startsWith(`records/${h}/`)), []);
});

test("without Professional, keeping chats is a setting that sends nothing", async () => {
  const u = user(server);
  u.session("claude-code", "f1", u.work("acme"), ["a.ts"]);
  await signIn(server, u, "free-chats@example.com");
  const api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  assert.match((await api("PATCH", "/v1/settings", { keepChats: "maybe" })).body.error, /keepChats must be true or false/);
  u.ws("sync");
  const h = sha("free-chats@example.com");
  assert.deepEqual((await blobs()).filter((b) => b.key.startsWith(`records/${h}/chats/`)), []);
});
