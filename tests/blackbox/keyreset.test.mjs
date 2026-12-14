// Starting over with a new record key (workstub key --new), for someone who lost the recovery
// code: the account's encrypted records and chats made with the old key are deleted, this computer
// sends everything again with the new key, and other computers are told to enter the new code,
// then send what they have, so sessions only they recorded are kept. Saving the code to a file.
import assert from "node:assert/strict";
import { createDecipheriv, createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page, planTokenOf, sessionOf, signIn, startPlan, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

const HOUR = 3600e3;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const blobs = async () => (await server.fake("/fake/blobs")).json();
const decrypt = (key, blob) => { const d = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12)); d.setAuthTag(blob.subarray(12, 28)); return Buffer.concat([d.update(blob.subarray(28)), d.final()]); };
const recoveryCode = (out) => /([0-9A-Z]{4}(?:-[0-9A-Z]{4}){12})/.exec(out)?.[1];
// workstub key, run as an agent runs it (not in a terminal): the code is saved to a file only the
// user can read, never printed.
const codeIn = (u) => {
  const r = u.ws("key");
  assert.equal(recoveryCode(r.out), undefined, "printed: " + r.out);
  assert.match(r.out, /saved in .*workstub-recovery-code\.txt/);
  return recoveryCode(readFileSync(join(u.out, "workstub-recovery-code.txt"), "utf8"));
};
const recordKeyOf = (u) => Buffer.from(JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "keys.json"), "utf8")).record, "base64");
const tokens = (u) => JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8"));

test("start over with a new key: old backups go, this computer sends everything again, the other computer enters the new code and keeps its own sessions; a crash midway is finished by running it again", async () => {
  const email = "noor@example.com", h = sha(email), mine = `records/${h}/`;
  const t = server.now().getTime() - 30 * HOUR;

  // The desk: two sessions, one with a chat kept.
  const desk = user(server);
  const chat = join(desk.dir, "chat.jsonl");
  writeFileSync(chat, JSON.stringify({ type: "user", message: "fix the export" }) + "\n");
  desk.record({ id: "d1", cwd: desk.work("acme"), start: t, minutes: 40, files: ["a.ts"] });
  const cwd = desk.work("acme");
  desk.hook("claude-code", { session_id: "d2", cwd, transcript_path: chat, hook_event_name: "SessionStart", source: "startup" });
  desk.hook("claude-code", { session_id: "d2", cwd, transcript_path: chat, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "b.ts" } });
  desk.hook("claude-code", { session_id: "d2", cwd, transcript_path: chat, hook_event_name: "SessionEnd", reason: "exit" });
  const first = await signIn(server, desk, email);
  assert.equal(first.code, 0, first.out);
  const codeFile = join(desk.out, "workstub-recovery-code.txt");
  // Run by the agent, not in a terminal: the new code goes to a file only the user can read.
  assert.equal(recoveryCode(first.out), undefined, "the code isn't printed for the agent:\n" + first.out);
  assert.ok(first.out.includes(codeFile), first.out);
  assert.match(first.out, /own terminal: workstub key/);
  const oldCode = recoveryCode(readFileSync(codeFile, "utf8"));
  assert.ok(oldCode);
  const saved = desk.ws("key", "--save");
  assert.equal(saved.code, 0, saved.out);
  assert.match(saved.out, new RegExp(codeFile.replace(/[.]/g, "\\.")));
  assert.match(readFileSync(codeFile, "utf8"), new RegExp(oldCode));
  assert.equal(statSync(codeFile).mode & 0o777, 0o600, "only you can read the file");
  await startPlan(server, desk);
  assert.equal((await accountApi(server, desk)("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  assert.equal(desk.ws("sync").code, 0);

  // The laptop: one session synced already.
  const laptop = user(server);
  laptop.record({ id: "l1", cwd: laptop.work("acme"), start: t + 2 * HOUR, minutes: 30, files: ["c.ts"] });
  assert.match((await signIn(server, laptop, email)).out, /recovery code/);
  assert.match(laptop.ws("key", "--use", oldCode).out, /Record key saved/);
  assert.match(laptop.ws("sync").out, /Sent 1 session/);
  assert.deepEqual((await blobs()).map((b) => b.key).sort(), [`${mine}chats/claude-code-d2`, `${mine}claude-code-d1`, `${mine}claude-code-d2`, `${mine}claude-code-l1`]);

  // Without being signed in, there is no starting over.
  const stranger = user(server);
  const refused = stranger.ws("key", "--new", "--yes");
  assert.equal(refused.code, 1);
  assert.match(refused.out, /Sign in first/);
  assert.equal((await server.api("POST", "/api/sync/key", { keyfp: "0".repeat(16) })).status, 401);

  // It says what happens and needs a typed yes; anything else changes nothing.
  const no = desk.run({ input: "no\n" }, "key", "--new");
  assert.equal(no.code, 1);
  assert.match(no.out, /deletes the encrypted records and chats/);
  assert.match(no.out, /records on this computer stay/i);
  assert.match(no.out, /Type yes/);
  assert.match(no.out, /Nothing changed/);
  assert.equal(codeIn(desk), oldCode);
  assert.equal((await blobs()).length, 4);

  // A crash right after the server deleted the old backups, before this computer took the new key.
  const crashed = desk.crashAfter("/api/sync/key", "key", "--new", "--yes");
  assert.notEqual(crashed.code, 0, crashed.out);
  assert.deepEqual((await blobs()).filter((b) => b.key.startsWith(mine)), [], "the old key's records and chats are gone");
  const told1 = (await (await server.fake("/fake/sent?to=" + encodeURIComponent(email))).json()).filter((m) => /record key was replaced/.test(m.subject));
  assert.equal(told1.length, 1, "the owner is emailed when the key is replaced");
  const stuck = desk.ws("sync");
  assert.equal(stuck.code, 1);
  assert.match(stuck.out, /workstub key --new/, "sync says how to finish");

  // Running it again carries on with the same new key; a crash while sending is finished too.
  const again = desk.crashAfter("/api/sync/session", "key", "--new", "--yes");
  assert.notEqual(again.code, 0, again.out);
  assert.match(again.out, /didn't finish/);
  assert.equal((await blobs()).filter((b) => b.key.startsWith(mine)).length, 1);

  // Running it again finishes: the new code, saved to the file (not printed), and everything sent again.
  const done = desk.run({ input: "yes\n" }, "key", "--new");
  assert.equal(done.code, 0, done.out);
  assert.equal(recoveryCode(done.out), undefined, done.out);
  const newCode = recoveryCode(readFileSync(codeFile, "utf8"));
  assert.ok(newCode && newCode !== oldCode, done.out);
  assert.match(done.out, /Sent 2 sessions/);
  assert.match(done.out, /Kept 1 chat/);
  assert.match(readFileSync(codeFile, "utf8"), new RegExp(newCode), "saved over the old code");
  assert.doesNotMatch(readFileSync(codeFile, "utf8"), new RegExp(oldCode));
  assert.equal(statSync(codeFile).mode & 0o777, 0o600);
  assert.equal(codeIn(desk), newCode);
  const key = recordKeyOf(desk);
  const after1 = await blobs();
  assert.deepEqual(after1.map((b) => b.key).sort(), [`${mine}chats/claude-code-d2`, `${mine}claude-code-d1`, `${mine}claude-code-d2`]);
  assert.equal(gunzipSync(decrypt(key, Buffer.from(after1.find((b) => b.key.includes("chats/")).data, "base64"))).toString(), readFileSync(chat, "utf8"));
  assert.match(desk.ws("sync").out, /up to date/);
  // Nothing on this computer was deleted.
  assert.equal(JSON.parse(desk.ws("status", "--json").out).recording.intact, 2);

  // The laptop still has the old key. A session recorded there now isn't sent: the sync the
  // recorder starts in the background is refused, with the reason in its log.
  laptop.record({ id: "l2", cwd: laptop.work("acme"), start: t + 4 * HOUR, minutes: 20, files: ["d.ts"] });
  const syncLog = join(laptop.env.WORKSTUB_HOME, "sync.log");
  const refusals = () => { try { return readFileSync(syncLog, "utf8").match(/new record key/g)?.length || 0; } catch { return 0; } };
  for (let i = 0; i < 100 && refusals() < 2; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(refusals(), 2, "both background syncs (session start and end) were refused");
  // Told plainly, nothing sent.
  const told = laptop.ws("sync");
  assert.equal(told.code, 1);
  assert.match(told.out, /new record key/);
  assert.match(told.out, /workstub key --use <code>/);
  assert.equal((await blobs()).length, 3);
  // With the new code, it sends what it has: the session synced before and the one never synced.
  assert.match(laptop.ws("key", "--use", newCode).out, /Record key saved/);
  const joined = laptop.ws("sync");
  assert.equal(joined.code, 0, joined.out);
  assert.match(joined.out, /Sent 2 sessions/);
  const all = await blobs();
  assert.deepEqual(all.map((b) => b.key).sort(), [`${mine}chats/claude-code-d2`, `${mine}claude-code-d1`, `${mine}claude-code-d2`, `${mine}claude-code-l1`, `${mine}claude-code-l2`]);
  assert.ok(decrypt(key, Buffer.from(all.find((b) => b.key.endsWith("l2")).data, "base64")).length > 0, "encrypted with the new key");
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const entries = (await server.api("GET", `/v1/entries?from=${day(t - 2 * 864e5)}&to=${day(t + 2 * 864e5)}`, null, sessionOf(laptop))).body.entries;
  for (const s of ["claude-code-d1", "claude-code-d2", "claude-code-l1", "claude-code-l2"]) assert.ok(entries.some((e) => e.session === s), `${s} is on the account`);
  assert.match(laptop.ws("sync").out, /up to date/);
});

test("starting over is limited per day", async () => {
  const u = user(server);
  await signIn(server, u, "rate@example.com");
  await startPlan(server, u);
  const plan = await planTokenOf(server, u);
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await server.api("POST", "/api/sync/key", { keyfp: i.toString(16).padStart(16, "0") }, plan)).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429]);
});

test("the hosted app can't show the recovery code: it says where it is and how to start over", async () => {
  const u = user(server);
  await signIn(server, u, "hosted@example.com");
  await startPlan(server, u);
  const p = await page();
  await p.goto(server.url + "/account");
  await p.evaluate((s) => localStorage.setItem("ws-session", s), sessionOf(u));
  await p.goto(server.url + "/app#settings");
  const box = p.locator("#s-recovery");
  await box.waitFor();
  assert.match(await box.textContent(), /workstub key/);
  assert.match(await box.textContent(), /--new/);
  assert.equal(await box.getByRole("button", { name: "Show" }).count(), 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});
