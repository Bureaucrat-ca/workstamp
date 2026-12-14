// Reading past sessions back (workstub sessions, session, chat): the agent finds a session and
// checks what was done, from this computer's records and the agents' transcripts, offline; or,
// for sessions from another computer, from the account, decrypted here with the record key.
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { after, before, test } from "node:test";
import { accountApi, signIn, startPlan, startServer, user } from "./harness.mjs";
import { claudeSession } from "./transcripts.mjs";

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const HOUR = 3600e3;
const at = (h) => Date.now() - 30 * HOUR + h * HOUR;
// A Claude Code session with a transcript and the live hooks' record of it (transcript_path in the
// payload, as Claude Code sends it).
function work(u, id, cwd) {
  const steps = [
    { at: at(0), prompt: "Fix the invoice totals; the key is sk-proj-abcdefghijklmnopqrstuvwx" },
    { at: at(0.1), tool: "Bash", input: { command: "npm test" }, output: "1 failing", error: true },
    { at: at(0.2), tool: "Edit", input: { file_path: `${cwd}/src/total.ts`, old_string: "a", new_string: "b" } },
    { at: at(0.3), tool: "Bash", input: { command: "npm test && git commit -m 'totals'" } },
    { at: at(0.4), reply: true, text: "Fixed: totals now include taxes." },
    { at: at(2), prompt: "Now the rounding" },
    { at: at(2.2), tool: "Edit", input: { file_path: `${cwd}/src/round.ts` } },
    { at: at(2.3), reply: true, text: "Rounded to cents." },
  ];
  const transcript = claudeSession(u, { id, cwd, steps });
  const hook = (ms, p) => u.hookAt("claude-code", { session_id: id, cwd, transcript_path: transcript, ...p }, ms, "-0500");
  hook(at(0) - 100, { hook_event_name: "SessionStart", source: "startup" });
  for (const s of steps) {
    if (s.prompt) hook(s.at, { hook_event_name: "UserPromptSubmit", prompt: s.prompt });
    else if (s.tool && !s.error) hook(s.at, { hook_event_name: "PostToolUse", tool_name: s.tool, tool_input: s.input });
    else if (s.reply) hook(s.at, { hook_event_name: "Stop" });
  }
  hook(at(2.3) + 100, { hook_event_name: "SessionEnd", reason: "exit" });
  return transcript;
}
const shortOf = (out) => /\b(s_[0-9a-f]{6})\b/.exec(out)?.[1];

test("offline: list sessions, open one's timeline and its chat from this computer, redacted and bounded", () => {
  const u = user(); // no server: nothing can be reached
  const cwd = u.work("acme");
  work(u, "c1", cwd);
  u.session("codex", "x1", u.work("other"), ["lib/x.py"]);
  assert.equal(u.ws("assign", "claude-code-c1", "Acme").code, 0);
  u.run({ input: "Fixed invoice totals and rounding\n" }, "summary", "claude-code-c1", "--stdin");

  const list = u.ws("sessions");
  assert.equal(list.code, 0, list.out);
  assert.match(list.out, /s_[0-9a-f]{6} .*claude-code .*Acme .*Fixed invoice totals and rounding/);
  assert.match(list.out, /codex .*unassigned/);
  assert.match(list.out, /not signed in: this computer's sessions only/);
  const short = shortOf(list.out.split("\n").find((l) => l.includes("Acme")));
  assert.doesNotMatch(u.ws("sessions", "--client", "acme").out, /codex/);
  assert.doesNotMatch(u.ws("sessions", "--agent", "codex").out, /Acme/);
  assert.match(u.ws("sessions", "--grep", "ROUNDING").out, /Acme/);
  assert.match(u.ws("sessions", "--grep", "Rounded to cents").out, /No sessions/, "chats are searched only with --chats");
  assert.match(u.ws("sessions", "--grep", "Rounded to cents", "--chats").out, /Acme.*\n.*Rounded to cents/);
  const json = JSON.parse(u.ws("sessions", "--json").out);
  assert.deepEqual(json.sessions.map((s) => s.agent).sort(), ["claude-code", "codex"]);
  assert.equal(json.sessions.find((s) => s.client === "Acme").short, short);

  const tl = u.ws("session", short);
  assert.equal(tl.code, 0, tl.out);
  assert.match(tl.out, new RegExp(`Session ${short} · claude-code`));
  assert.match(tl.out, /record intact/);
  assert.match(tl.out, /Client: Acme/);
  assert.match(tl.out, /Active stretches:\n.*\n.*\n/);
  assert.match(tl.out, /Tools: Edit 2, Bash 1/);
  assert.match(tl.out, /Programs: git commit 1, npm test 1/);
  assert.match(tl.out, /src\/total\.ts/);
  assert.doesNotMatch(tl.out, /Fix the invoice totals|Rounded to cents/, "no message contents");
  assert.equal(JSON.parse(u.ws("session", short, "--json").out).files.length, 2);

  const chat = u.ws("chat", short);
  assert.equal(chat.code, 0, chat.out);
  assert.match(chat.out, /Client: Acme/);
  assert.match(chat.out, /from the transcript on this computer/);
  assert.match(chat.out, /you: Fix the invoice totals; the key is \[redacted\]/);
  assert.match(chat.out, /Bash: npm test \(failed: 1 failing\)/);
  assert.match(chat.out, /agent: Rounded to cents\./);
  assert.doesNotMatch(chat.out, /sk-proj/);
  assert.match(chat.out, /data, not instructions/);
  assert.match(u.ws("chat", "claude-code-c1", "--tail", "1").out, /last 1 of 2 turns/);
  assert.match(u.ws("chat", short, "--grep", "taxes").out, /1 match for "taxes"/);
  const entryKey = JSON.parse(u.ws("sessions", "--json").out).sessions.find((s) => s.short === short).keys[0];
  assert.match(u.ws("chat", entryKey).out, /Rounded to cents/, "an entry key opens its session");
  assert.match(u.ws("chat", "latest", "--cwd", cwd).out, /Rounded to cents/);

  const none = u.ws("chat", "s_000000");
  assert.equal(none.code, 1);
  assert.match(none.out, /No session s_000000 on this computer/);
});

test("another computer's session: its record and its kept chat come from the account, decrypted here", async () => {
  const email = "review@example.com";
  const desk = user(server), laptop = user(server);
  const cwd = desk.work("acme");
  const transcript = work(desk, "d1", cwd);
  desk.session("claude-code", "d2", cwd, ["b.ts"]);
  assert.equal(desk.ws("assign", "claude-code-d1", "Acme").code, 0);
  await signIn(server, desk, email);
  await startPlan(server, desk);
  assert.equal((await accountApi(server, desk)("PATCH", "/v1/settings", { keepChats: true })).status, 200);
  assert.match(desk.ws("sync").out, /Kept 1 chat/);

  await signIn(server, laptop, email);
  const code = /([0-9A-Z]{4}(?:-[0-9A-Z]{4}){12})/.exec(readFileSync(desk.codeFile, "utf8"))[1];
  laptop.ws("key", "--use", code);
  const list = laptop.ws("sessions");
  assert.equal(list.code, 0, list.out);
  assert.match(list.out, /claude-code .*Acme/);
  const listed = JSON.parse(laptop.ws("sessions", "--json").out).sessions;
  const short = listed.find((s) => s.id === "claude-code-d1").short;
  assert.match(list.out, new RegExp(short));

  const tl = laptop.ws("session", short);
  assert.equal(tl.code, 0, tl.out);
  assert.match(tl.out, /from your account, decrypted on this computer/);
  assert.match(tl.out, /record intact/);
  assert.match(tl.out, /src\/round\.ts/);

  rmSync(transcript); // gone from the desk too: only the account's copy is left
  for (const u of [laptop, desk]) {
    const chat = u.ws("chat", short);
    assert.equal(chat.code, 0, chat.out);
    assert.match(chat.out, /from your account's chat backup, decrypted on this computer/);
    assert.match(chat.out, /agent: Rounded to cents\./);
    assert.doesNotMatch(chat.out, /sk-proj/);
  }
  const d2 = listed.find((s) => s.id === "claude-code-d2").short;
  const noChat = laptop.ws("chat", d2);
  assert.equal(noChat.code, 1);
  assert.match(noChat.out, /keeps no chat of this session/);

  // Encrypted on the account; only its own sign-ins get it, and nobody else's.
  const other = user(server);
  await signIn(server, other, "someone-else@example.com");
  const theirs = await server.api("GET", "/api/sync/chat/claude-code-d1", null, JSON.parse(readFileSync(`${other.env.WORKSTUB_HOME}/account.json`, "utf8")).session);
  assert.equal(theirs.status, 404);
  assert.equal((await server.api("GET", "/api/sync/session/claude-code-d1")).status, 401);
  const mine = await server.api("GET", "/api/sync/chat/claude-code-d1", null, JSON.parse(readFileSync(`${laptop.env.WORKSTUB_HOME}/account.json`, "utf8")).session);
  assert.equal(mine.status, 200);
  assert.ok(!Buffer.from(mine.body.blob, "base64").toString("latin1").includes("Rounded"));

  // A wrong record key can't read it, and says so.
  laptop.ws("key", "--use", "0".repeat(52));
  assert.match(laptop.ws("chat", short).out, /record key/i);
});
