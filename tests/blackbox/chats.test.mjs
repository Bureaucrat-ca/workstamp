// Keeping chats (opt-in, Professional): each session's agent transcript is encrypted on the
// computer with the record key and kept next to its record. Off by default; turning it off stops
// uploads, and uploaded chats can be deleted.
import assert from "node:assert/strict";
import { createDecipheriv, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { after, before, test } from "node:test";
import { accountApi, closeBrowser, page, sessionOf, signIn, startPlan, siteSessionOf, startServer, user } from "./harness.mjs";

let server;
before(async () => { server = await startServer(); });
after(async () => { server.stop(); await closeBrowser(); });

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
  const session = await siteSessionOf(server, u);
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

  // Deleting the account removes chats with everything else under the account's records. (The
  // deleted chat isn't sent again when keeping is back on: a new session's is.)
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  writeFileSync(chat, "{\"a\":1}\n");
  u.ws("sync");
  assert.deepEqual(await chats(), []);
  u.hook("claude-code", { session_id: "c3", cwd, transcript_path: chat, hook_event_name: "SessionStart", source: "startup" });
  u.hook("claude-code", { session_id: "c3", cwd, transcript_path: chat, hook_event_name: "UserPromptSubmit", prompt: "x" });
  u.hook("claude-code", { session_id: "c3", cwd, transcript_path: chat, hook_event_name: "SessionEnd", reason: "exit" });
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

// A session with a chat: the hook names its transcript.
function chatSession(u, id, cwd, path, text) {
  writeFileSync(path, JSON.stringify({ type: "user", message: text }) + "\n");
  u.hooks("claude-code", [
    { session_id: id, cwd, transcript_path: path, hook_event_name: "SessionStart", source: "startup" },
    { session_id: id, cwd, transcript_path: path, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: `${id}.ts` } },
    { session_id: id, cwd, transcript_path: path, hook_event_name: "SessionEnd", reason: "exit" },
  ]);
}
const grow = (path) => writeFileSync(path, readFileSync(path, "utf8") + JSON.stringify({ type: "assistant", message: "more" }) + "\n");

test("chats are listed and deleted one by one or all, through /v1, for any account; a deleted chat is never sent again", async () => {
  const email = "noor@example.com", h = sha(email);
  const u = user(server);
  const cwd = u.work("acme");
  const t = (id) => join(u.dir, `${id}.jsonl`);
  for (const id of ["d1", "d2"]) chatSession(u, id, cwd, t(id), `chat ${id}`);
  chatSession(u, "d3", u.work("elsewhere"), t("d3"), "chat d3");
  assert.equal(u.ws("assign", "claude-code-d1", "Acme").code, 0);
  assert.equal(u.ws("assign", "--folder", "Acme", "--cwd", cwd).code, 0); // d2, in the same folder, follows
  await signIn(server, u, email);
  await startPlan(server, u);
  const api = accountApi(server, u);
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  u.ws("sync");
  const kept = async () => (await blobs()).filter((b) => b.key.startsWith(`records/${h}/chats/`)).map((b) => b.key.slice(`records/${h}/chats/`.length)).sort();
  assert.deepEqual(await kept(), ["claude-code-d1", "claude-code-d2", "claude-code-d3"]);

  // The list: each chat's session, who it is for, its day and its size.
  const listed = await api("GET", "/v1/chats");
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const today = server.now().toLocaleDateString("en-CA");
  const d1 = listed.body.chats.find((c) => c.session === "claude-code-d1");
  assert.deepEqual({ ...d1, bytes: typeof d1.bytes, last: typeof d1.last }, { session: "claude-code-d1", client: "Acme", date: today, last: "string", bytes: "number" });
  assert.ok(d1.bytes > 0);
  assert.equal(listed.body.chats.find((c) => c.session === "claude-code-d2").client, "Acme", "chosen for its folder");
  assert.equal(listed.body.chats.find((c) => c.session === "claude-code-d3").client, null);

  // One deleted: gone from storage at once. The computer doesn't send it again, even when the
  // chat grows, nor after forgetting what it sent; the others still go, and new sessions too.
  assert.equal((await api("DELETE", "/v1/chats/claude-code-d1")).body.deleted, "claude-code-d1");
  assert.deepEqual(await kept(), ["claude-code-d2", "claude-code-d3"]);
  assert.equal((await api("DELETE", "/v1/chats/claude-code-d1")).status, 404);
  assert.equal((await api("DELETE", "/v1/chats/claude-code-d")).status, 404, "a name's prefix deletes nothing");
  grow(t("d1")); grow(t("d2"));
  u.ws("sync");
  assert.deepEqual(await kept(), ["claude-code-d2", "claude-code-d3"]);
  const state = join(u.env.WORKSTUB_HOME, "sync.json");
  const s = JSON.parse(readFileSync(state, "utf8")); delete s.chats; writeFileSync(state, JSON.stringify(s));
  u.ws("sync");
  assert.deepEqual(await kept(), ["claude-code-d2", "claude-code-d3"], "the account tells the computer which chats were deleted");
  chatSession(u, "d4", cwd, t("d4"), "chat d4");
  u.ws("sync");
  assert.deepEqual(await kept(), ["claude-code-d2", "claude-code-d3", "claude-code-d4"]);

  // An older helper sending a deleted chat anyway: the account doesn't keep it.
  const plan = (await server.api("GET", "/api/plan", null, sessionOf(u))).body.token;
  const cfg = (await server.api("GET", "/api/sync/config", null, plan)).body;
  assert.deepEqual(cfg.deletedChats, ["claude-code-d1"]);
  const { device, record } = JSON.parse(readFileSync(join(u.env.WORKSTUB_HOME, "keys.json"), "utf8"));
  const old = await server.api("POST", "/api/sync/chat", { device: { id: device.id, public: device.public }, keyfp: createHash("sha256").update(Buffer.concat([Buffer.from("workstub-key-v1"), Buffer.from(record, "base64")])).digest("hex").slice(0, 16), session: "claude-code-d1", blob: "AAAA" }, plan);
  assert.equal(old.status, 200, JSON.stringify(old.body));
  assert.deepEqual(await kept(), ["claude-code-d2", "claude-code-d3", "claude-code-d4"]);

  // After Professional ends, the chats are still listed and deleted, with a session or an API key.
  const manage = (await server.api("POST", "/api/portal", null, await siteSessionOf(server, u))).body.url;
  assert.equal((await fetch(manage, { redirect: "manual" })).status, 303);
  assert.equal((await server.api("GET", "/api/plan", null, sessionOf(u))).body.plan, null);
  assert.equal((await api("GET", "/v1/chats")).body.chats.length, 3);
  const key = (await server.api("POST", "/api/apikeys", { name: "script" }, await siteSessionOf(server, u))).body.key;
  assert.equal((await server.api("DELETE", "/v1/chats/claude-code-d4", null, key)).status, 200);
  const all = await api("DELETE", "/v1/chats");
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.equal(all.body.deleted, 2);
  assert.deepEqual(await kept(), []);
  assert.deepEqual((await api("GET", "/v1/chats")).body.chats, []);
  assert.equal((await blobs()).filter((b) => b.key.startsWith(`records/${h}/`)).length, 4, "the records stay");

  // A plan again, keepChats still on: only new sessions' chats go.
  await startPlan(server, u);
  for (const id of ["d2", "d3", "d4"]) grow(t(id));
  chatSession(u, "d5", cwd, t("d5"), "chat d5");
  u.ws("sync");
  assert.deepEqual(await kept(), ["claude-code-d5"]);
});


// A computer keeping chats for three sessions on a Professional account, and a browser signed in to it.
async function keeping(email) {
  const h = sha(email);
  const u = user(server);
  chatSession(u, "w1", u.work("acme"), join(u.dir, "w1.jsonl"), "chat w1");
  for (const id of ["w2", "w3"]) chatSession(u, id, u.work("elsewhere"), join(u.dir, `${id}.jsonl`), `chat ${id}`);
  assert.equal(u.ws("assign", "claude-code-w1", "Acme").code, 0);
  await signIn(server, u, email);
  await startPlan(server, u);
  assert.equal((await accountApi(server, u)("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  u.ws("sync");
  // These sessions are a minute long, billed 0.00 h and so not listed: an hour set by hand is.
  const w1 = `claude-code-w1|${server.now().toLocaleDateString("en-CA")}`;
  assert.equal((await accountApi(server, u)("PATCH", `/v1/entries/${encodeURIComponent(w1)}`, { hours: 1 })).status, 200);
  const kept = async () => (await blobs()).filter((b) => b.key.startsWith(`records/${h}/chats/`)).map((b) => b.key.slice(`records/${h}/chats/`.length)).sort();
  assert.equal((await kept()).length, 3);
  const p = await page();
  await p.goto(server.url + "/account");
  await p.evaluate((s) => localStorage.setItem("ws-session", s), await siteSessionOf(server, u));
  return { u, p, kept };
}
// Answers the next confirm() dialog; returns its message.
const answer = (p, yes) => new Promise((ok) => p.once("dialog", async (d) => { const m = d.message(); await (yes ? d.accept() : d.dismiss()); ok(m); }));

test("the app: a session with a chat backup has Delete chat, confirmed; Settings lists every chat with Delete and Delete all", async () => {
  const { p, kept } = await keeping("app-chats@example.com");
  await p.goto(server.url + "/app#work/list");
  const row = p.locator("#w-rows tr", { hasText: "Acme" }).first();
  await row.waitFor();
  // Sessions waiting for a client show it in the list.
  assert.equal(await p.locator("#w-ask-rows").getByRole("button", { name: /^Delete chat/ }).count(), 2);
  // An assigned session shows it on its entry's screen.
  await row.getByRole("link", { name: /^View/ }).click();
  const del = p.getByRole("button", { name: "Delete chat backup" });
  await del.waitFor();

  // Cancelled: nothing goes. Confirmed: that chat goes, and its button with it.
  let asked = answer(p, false);
  await del.click();
  assert.match(await asked, /Delete the chat backup of claude-code-w1/);
  assert.equal((await kept()).length, 3);
  asked = answer(p, true);
  await del.click();
  await asked;
  await del.waitFor({ state: "hidden" });
  assert.deepEqual(await kept(), ["claude-code-w2", "claude-code-w3"]);

  // Settings: the list, with each chat's session, client, day and size.
  await p.goto(server.url + "/app#settings/data");
  const list = p.locator("#chat-list");
  await list.locator("tbody tr").first().waitFor();
  assert.equal(await list.locator("tbody tr").count(), 2);
  const first = list.locator("tbody tr", { has: p.locator("[title=claude-code-w2]") });
  assert.match(await first.textContent(), /\d{4}-\d\d-\d\d/);
  assert.match(await first.textContent(), /\d+ (B|KB)/);
  asked = answer(p, true);
  await first.getByRole("button", { name: /^Delete/ }).click();
  await asked;
  await p.waitForFunction(() => document.querySelectorAll("#chat-list tbody tr").length === 1);
  assert.deepEqual(await kept(), ["claude-code-w3"]);
  asked = answer(p, false);
  await list.getByRole("button", { name: "Delete all chats" }).click();
  assert.match(await asked, /all 1 chat backup/);
  assert.deepEqual(await kept(), ["claude-code-w3"]);
  asked = answer(p, true);
  await list.getByRole("button", { name: "Delete all chats" }).click();
  await asked;
  await list.getByText("No chat backups").waitFor();
  assert.deepEqual(await kept(), []);
  assert.match(await p.textContent("[data-view=settings]"), /delete them/);
  assert.doesNotMatch(await p.textContent("[data-view=settings]"), /support@workstub\.dev/);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("Settings lists and deletes chat backups after Professional ends, when the rest of the app is closed to the account", async () => {
  const { u, p, kept } = await keeping("lapsed-chats@example.com");
  const manage = (await server.api("POST", "/api/portal", null, await siteSessionOf(server, u))).body.url;
  assert.equal((await fetch(manage, { redirect: "manual" })).status, 303);
  await p.goto(server.url + "/app");
  await p.locator("[data-view=home]:not([hidden])").waitFor();

  await p.goto(server.url + "/app#settings/data");
  const list = p.locator("#chat-list");
  await list.locator("tbody tr").first().waitFor();
  assert.equal(await list.locator("tbody tr").count(), 3);
  assert.match(await list.locator("tbody tr", { has: p.locator("[title=claude-code-w1]") }).textContent(), /Acme/);
  let asked = answer(p, true);
  await list.locator("tbody tr", { has: p.locator("[title=claude-code-w1]") }).getByRole("button", { name: /^Delete/ }).click();
  await asked;
  await p.waitForFunction(() => document.querySelectorAll("#chat-list tbody tr").length === 2);
  assert.deepEqual(await kept(), ["claude-code-w2", "claude-code-w3"]);
  asked = answer(p, true);
  await list.getByRole("button", { name: "Delete all chats" }).click();
  await asked;
  await list.getByText("No chat backups").waitFor();
  assert.deepEqual(await kept(), []);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test("a session of no time (no entry, nothing billed) is still listed: in workstub sessions, and its kept chat with its client and day", async () => {
  const email = "zed@example.com", u = user(server), cwd = u.work("zero");
  const chat = join(u.dir, "chat-z.jsonl");
  writeFileSync(chat, JSON.stringify({ type: "user", message: "look at the build" }) + "\n");
  // Every event at the same moment: prompts, no time recorded, so no entry.
  const when = new Date(Date.now() - 26 * 3600e3), pad = (n) => String(n).padStart(2, "0");
  const localDay = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
  for (const p of [{ hook_event_name: "SessionStart", source: "startup" }, { hook_event_name: "UserPromptSubmit", prompt: "look at the build" }, { hook_event_name: "SessionEnd", reason: "exit" }])
    u.hookAt("claude-code", { session_id: "z1", cwd, transcript_path: chat, ...p }, when.getTime(), "+00:00");
  await signIn(server, u, email);
  const api = accountApi(server, u);
  assert.equal((await api("PUT", "/v1/clients/Acme", { rate: 100 })).status, 200);
  await startPlan(server, u);
  assert.equal(u.ws("assign", "claude-code-z1", "Acme").code, 0);
  assert.equal((await api("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  assert.equal(u.ws("sync").code, 0);
  // Nothing billed: no entry.
  const { entries } = (await api("GET", `/v1/entries?from=${localDay}&to=${localDay}`)).body;
  assert.equal(entries.filter((e) => e.session === "claude-code-z1").length, 0);
  // workstub sessions lists it, at no time, with its client.
  const out = u.ws("sessions").out;
  assert.match(out, /s_\w+\s+\w{3} \d+\s+claude-code\s+Acme\s+0\.00 h/, out);
  // Its kept chat: its client, and when it was last worked.
  const listed = (await api("GET", "/v1/chats")).body.chats.find((c) => c.session === "claude-code-z1");
  assert.equal(listed.client, "Acme");
  assert.ok(Math.abs(Date.parse(listed.last) - when.getTime()) < 1000, listed.last);
  // The app shows its day, in the browser's time.
  const p = await page({ width: 1280 });
  await p.goto(server.url + "/contact");
  await p.evaluate((s) => { localStorage.setItem("ws-session", s); localStorage.setItem("ws-consent", "no"); }, await siteSessionOf(server, u));
  await p.goto(server.url + "/app#settings/data");
  await p.waitForFunction(() => document.querySelectorAll("#chat-list tbody tr").length === 1);
  const row = await p.textContent("#chat-list tbody tr");
  assert.match(row, /Acme/);
  assert.ok(row.includes(localDay), row);
  assert.deepEqual(p.errors, []);
  await p.close();
});
