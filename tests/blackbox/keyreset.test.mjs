// Record keys, one per computer: a second computer syncs with a key of its own, workstub key shows
// this computer's recovery code (for reinstalling it: key --use), and key --new on one computer
// deletes only what it sent, then sends it again. An account from before, with one key shared by
// its computers, keeps working. Saving the code to a file.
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
  assert.match(r.out, /saved in .*recovery-code\.txt/);
  return recoveryCode(readFileSync(u.codeFile, "utf8"));
};
const recordKeyOf = (u) => Buffer.from(JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "keys.json"), "utf8")).record, "base64");
const tokens = (u) => JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "account.json"), "utf8"));

const keyFile = (u) => JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "keys.json"), "utf8"));
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

test("two computers, a key each: the second syncs without a prompt; key --new on it leaves the first's records alone; a crash midway is finished by running it again; a reinstall restores its key with its code", async () => {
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
  const codeFile = desk.codeFile;
  // Run by the agent, not in a terminal: the new code goes to a file only the user can read.
  assert.equal(recoveryCode(first.out), undefined, "the code isn't printed for the agent:\n" + first.out);
  assert.ok(first.out.includes(codeFile), first.out);
  assert.match(first.out, /own terminal: workstub key/);
  assert.doesNotMatch(first.out, /other computers/);
  const deskCode = recoveryCode(readFileSync(codeFile, "utf8"));
  assert.ok(deskCode);
  const saved = desk.ws("key", "--save");
  assert.equal(saved.code, 0, saved.out);
  assert.match(saved.out, new RegExp(codeFile.replace(/[.]/g, "\\.")));
  assert.match(readFileSync(codeFile, "utf8"), new RegExp(deskCode));
  assert.doesNotMatch(readFileSync(codeFile, "utf8"), /another computer/);
  assert.equal(statSync(codeFile).mode & 0o777, 0o600, "only you can read the file");
  await startPlan(server, desk);
  assert.equal((await accountApi(server, desk)("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  assert.equal(desk.ws("sync").code, 0);

  // The laptop: signed in, it makes its own key and sends its session, with nothing to type.
  const laptop = user(server);
  laptop.record({ id: "l1", cwd: laptop.work("acme"), start: t + 2 * HOUR, minutes: 30, files: ["c.ts"] });
  const joined = await signIn(server, laptop, email);
  assert.equal(joined.code, 0, joined.out);
  assert.match(joined.out, /Sent 1 session/);
  assert.doesNotMatch(joined.out, /--use|another computer|other computers/);
  const lapCode = codeIn(laptop);
  assert.ok(lapCode && lapCode !== deskCode, "a key of its own");
  assert.deepEqual((await blobs()).map((b) => b.key).sort(), [`${mine}chats/claude-code-d2`, `${mine}claude-code-d1`, `${mine}claude-code-d2`, `${mine}claude-code-l1`]);
  assert.ok(decrypt(recordKeyOf(laptop), Buffer.from((await blobs()).find((b) => b.key.endsWith("l1")).data, "base64")).length > 0, "encrypted with the laptop's key");
  const deskBlobs = async () => (await blobs()).filter((b) => /claude-code-d/.test(b.key)).map((b) => [b.key, b.data]).sort();
  const deskBefore = await deskBlobs();

  // Without being signed in, there is no starting over.
  const stranger = user(server);
  const refused = stranger.ws("key", "--new", "--yes");
  assert.equal(refused.code, 1);
  assert.match(refused.out, /Sign in first/);
  assert.equal((await server.api("POST", "/api/sync/key", { keyfp: "0".repeat(16) })).status, 401);

  // It says what happens and needs a typed yes; anything else changes nothing.
  const no = laptop.run({ input: "no\n" }, "key", "--new");
  assert.equal(no.code, 1);
  assert.match(no.out, /deletes the encrypted records and chats this computer sent/);
  assert.match(no.out, /records on this computer stay/i);
  assert.doesNotMatch(no.out, /other computers|another computer/);
  assert.match(no.out, /Type yes/);
  assert.match(no.out, /Nothing changed/);
  assert.equal(codeIn(laptop), lapCode);
  assert.equal((await blobs()).length, 4);

  // A crash right after the server deleted the laptop's backup, before the laptop took the new key.
  const crashed = laptop.crashAfter("/api/sync/key", "key", "--new", "--yes");
  assert.notEqual(crashed.code, 0, crashed.out);
  assert.deepEqual((await blobs()).filter((b) => b.key.endsWith("l1")), [], "the laptop's old-key record is gone");
  assert.deepEqual(await deskBlobs(), deskBefore, "the desk's records and chat stay as they were");
  const told = (await (await server.fake("/fake/sent?to=" + encodeURIComponent(email))).json()).filter((m) => /record key was replaced/.test(m.subject));
  assert.equal(told.length, 1, "the owner is emailed when a key is replaced");
  const stuck = laptop.ws("sync");
  assert.equal(stuck.code, 1);
  assert.match(stuck.out, /workstub key --new/, "sync says how to finish");
  // Meanwhile the desk syncs as before.
  desk.record({ id: "d3", cwd: desk.work("acme"), start: t + 3 * HOUR, minutes: 10, files: ["e.ts"] });
  assert.equal(desk.ws("sync").code, 0);
  assert.ok((await blobs()).some((b) => b.key.endsWith("claude-code-d3")), "sent (by the recorder's own sync, or this one)");

  // Running it again finishes: the new code, saved to the file (not printed), the laptop's session sent again.
  const done = laptop.run({ input: "yes\n" }, "key", "--new");
  assert.equal(done.code, 0, done.out);
  assert.equal(recoveryCode(done.out), undefined, done.out);
  const newCode = recoveryCode(readFileSync(laptop.codeFile, "utf8"));
  assert.ok(newCode && newCode !== lapCode, done.out);
  assert.match(done.out, /Sent 1 session/);
  assert.equal(codeIn(laptop), newCode);
  const all = await blobs();
  assert.ok(decrypt(recordKeyOf(laptop), Buffer.from(all.find((b) => b.key.endsWith("l1")).data, "base64")).length > 0, "encrypted with the new key");
  assert.deepEqual((await deskBlobs()).filter(([k]) => !k.endsWith("d3")), deskBefore, "the desk's records and chat are untouched");
  assert.equal(gunzipSync(decrypt(recordKeyOf(desk), Buffer.from(all.find((b) => b.key.includes("chats/")).data, "base64"))).toString(), readFileSync(chat, "utf8"));
  assert.match(laptop.ws("sync").out, /up to date/);
  assert.match(desk.ws("sync").out, /up to date/);
  assert.equal(JSON.parse(laptop.ws("status", "--json").out).recording.intact, 1, "nothing on the laptop was deleted");

  // The laptop installed again (an empty Workstub folder): it signs in, then takes its key back
  // with its code, and reads its own session from the account again.
  const again = user(server);
  assert.equal((await signIn(server, again, email)).code, 0);
  const used = again.ws("key", "--use", newCode.toLowerCase());
  assert.equal(used.code, 0, used.out);
  assert.match(used.out, /Record key saved/);
  assert.equal(codeIn(again), newCode);
  const short = JSON.parse(again.ws("sessions", "--json").out).sessions.find((s) => s.id === "claude-code-l1").short;
  const tl = again.ws("session", short);
  assert.equal(tl.code, 0, tl.out);
  assert.match(tl.out, /from your account, decrypted on this computer/);
  assert.match(again.ws("session", JSON.parse(again.ws("sessions", "--json").out).sessions.find((s) => s.id === "claude-code-d1").short).out, /Recorded on another computer/);
  const entries = (await server.api("GET", `/v1/entries?from=${day(t - 2 * 864e5)}&to=${day(t + 2 * 864e5)}`, null, sessionOf(laptop))).body.entries;
  for (const s of ["claude-code-d1", "claude-code-d2", "claude-code-d3", "claude-code-l1"]) assert.ok(entries.some((e) => e.session === s), `${s} is on the account`);
});

test("an account from before, with one key shared by its computers: both keep syncing and reading back, a new computer gets its own key, and key --new on one leaves the other's records", async () => {
  const email = "shared@example.com";
  const t = server.now().getTime() - 30 * HOUR;
  const desk = user(server), laptop = user(server);
  desk.record({ id: "d1", cwd: desk.work("acme"), start: t, minutes: 40, files: ["a.ts"] });
  assert.equal((await signIn(server, desk, email)).code, 0);
  // The laptop took the desk's key with its code, as computers did then.
  laptop.record({ id: "l1", cwd: laptop.work("acme"), start: t + HOUR, minutes: 20, files: ["b.ts"] });
  writeFileSync(join(laptop.env.WORKSTUB_HOME, "keys.json"), JSON.stringify({ record: keyFile(desk).record }), { mode: 0o600 });
  assert.equal((await signIn(server, laptop, email)).code, 0);
  // The account as it was kept then: one key for the account, none per computer.
  assert.equal((await server.fake("/fake/legacy-keys?email=" + encodeURIComponent(email))).status, 200);

  desk.record({ id: "d2", cwd: desk.work("acme"), start: t + 2 * HOUR, minutes: 10, files: ["c.ts"] });
  laptop.record({ id: "l2", cwd: laptop.work("acme"), start: t + 3 * HOUR, minutes: 10, files: ["d.ts"] });
  for (const u of [desk, laptop]) { const r = u.ws("sync"); assert.equal(r.code, 0, r.out); }
  for (const s of ["d2", "l2"]) assert.ok((await blobs()).some((b) => b.key.endsWith(`claude-code-${s}`)), `${s} sent`);
  const ids = (u) => Object.fromEntries(JSON.parse(u.ws("sessions", "--json").out).sessions.map((s) => [s.id, s.short]));
  // Both still hold the one key, so each reads the other's sessions as before.
  assert.match(laptop.ws("session", ids(laptop)["claude-code-d1"]).out, /decrypted on this computer/);

  // A new computer gets its own key, with nothing to type.
  const third = user(server);
  third.record({ id: "t1", cwd: third.work("acme"), start: t + 4 * HOUR, minutes: 10, files: ["e.ts"] });
  const joined = await signIn(server, third, email);
  assert.match(joined.out, /Sent 1 session/);
  assert.notEqual(keyFile(third).record, keyFile(desk).record);
  assert.match(third.ws("session", ids(third)["claude-code-l1"]).out, /Recorded on another computer/);

  // key --new on the laptop: only its own sessions go; the desk's, sent with the same old key, stay.
  const before1 = (await blobs()).filter((b) => /claude-code-(d|t)/.test(b.key)).map((b) => b.key).sort();
  const fresh = await signIn(server, laptop, email);
  assert.equal(fresh.code, 0, fresh.out);
  const done = laptop.ws("key", "--new", "--yes");
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /Sent 2 sessions/);
  assert.deepEqual((await blobs()).filter((b) => /claude-code-(d|t)/.test(b.key)).map((b) => b.key).sort(), before1);
  desk.record({ id: "d3", cwd: desk.work("acme"), start: t + 5 * HOUR, minutes: 10, files: ["f.ts"] });
  const later = desk.ws("sync");
  assert.equal(later.code, 0, later.out);
  assert.ok((await blobs()).some((b) => b.key.endsWith("claude-code-d3")));
});

test("starting over is limited per day", async () => {
  const u = user(server);
  await signIn(server, u, "rate@example.com");
  await startPlan(server, u);
  const plan = await planTokenOf(server, u);
  const { id, public: pub } = keyFile(u).device, device = { id, public: pub };
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await server.api("POST", "/api/sync/key", { device, keyfp: i.toString(16).padStart(16, "0") }, plan)).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429]);
});

test("the hosted app can't show the recovery code: it says where it is and how to start over", async () => {
  const u = user(server);
  await signIn(server, u, "hosted@example.com");
  await startPlan(server, u);
  const p = await page();
  await p.goto(server.url + "/account");
  await p.evaluate((s) => localStorage.setItem("ws-session", s), sessionOf(u));
  await p.goto(server.url + "/app#settings/data");
  const box = p.locator("#s-recovery");
  await box.waitFor();
  assert.match(await box.textContent(), /workstub key/);
  assert.match(await box.textContent(), /--new/);
  assert.equal(await box.getByRole("button", { name: "Show" }).count(), 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});

// Asking a command for help shows the help, and changes nothing (no key made, nothing sent).
test("any command with --help shows the help and does nothing", () => {
  const u = user(server);
  for (const cmd of ["key", "sync", "login"]) {
    const r = u.ws(cmd, "--help");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^workstub: the Workstub plugin's helper/, cmd);
  }
});
