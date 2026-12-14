// The Workstub folder (lib/home.mjs) as a user meets it after updating from a version that kept
// it in ~/.workstub: moved by the first hook or helper run, merged when both exist, with hooks
// firing together; the setup offer; near-duplicate client names.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { editDistance, nearNames, sameName } from "../../lib/names.mjs";
import { ROOT, WIN, hook, hookAsync, workstub } from "../recorders.mjs";

const mode = (p) => statSync(p).mode & 0o777;
const posix = { skip: WIN && "POSIX modes" };
const dataDir = (user) => WIN ? join(user, "AppData", "Roaming", "Workstub") : process.platform === "darwin" ? join(user, "Library", "Application Support", "Workstub") : join(user, ".local", "share", "workstub");
function walk(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out); else out.push(relative(base, p).split(sep).join("/"));
  }
  return out.sort();
}

// A user with their own home folder, nothing pointing Workstub anywhere.
function user() {
  const dir = mkdtempSync(join(tmpdir(), "ws-home-"));
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, APPDATA: join(dir, "AppData", "Roaming"), XDG_DATA_HOME: "", WORKSTUB_HOME: "", WORKSTUB_API: "http://127.0.0.1:9", CLAUDE_CONFIG_DIR: join(dir, ".claude"), CODEX_HOME: join(dir, ".codex") };
  const old = join(dir, ".workstub"), now = dataDir(dir);
  const ws = (...args) => { const r = workstub(args, { cwd: dir, env }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  const start = (id, cwd = "/w/app") => hook("claude-code", { session_id: id, cwd, hook_event_name: "SessionStart", source: "startup" }, env);
  return { dir, env, old, now, ws, start };
}
// A session recorded into a given folder, at a time in November.
// (Through a folder of its own: WORKSTUB_HOME set to ~/.workstub itself counts as unset, and moves it.)
function recordInto(u, folder, id, at = "2026-11-10T15:00:00.000Z") {
  const stage = join(u.dir, "stage");
  hook("claude-code", { session_id: id, cwd: "/w/app", hook_event_name: "Stop" }, { ...u.env, WORKSTUB_HOME: stage, WORKSTUB_NOW: at, WORKSTUB_OFFSET: "-0500" });
  cpSync(stage, folder, { recursive: true });
  rmSync(stage, { recursive: true });
}
const text = (p) => readFileSync(p, "utf8");
// What a version before 0.7 left: records, a key and a sign-in, owner only.
function oldInstall(u, more = {}) {
  mkdirSync(u.old, { recursive: true, mode: 0o700 });
  recordInto(u, u.old, "a"); recordInto(u, u.old, "b");
  writeFileSync(join(u.old, "keys.json"), "{\"record\":\"old\"}\n", { mode: 0o600 });
  writeFileSync(join(u.old, "account.json"), "{\"email\":\"a@example.com\"}\n", { mode: 0o600 });
  for (const [name, text] of Object.entries(more)) { mkdirSync(join(u.old, name, ".."), { recursive: true }); writeFileSync(join(u.old, name), text); }
}

test("a fresh install keeps everything in the system's data folder, and makes no ~/.workstub or ~/Workstub", () => {
  const u = user();
  u.start("s1");
  assert.equal(u.ws("status").code, 0);
  assert.ok(existsSync(join(u.now, "records")));
  assert.ok(!existsSync(u.old) && !existsSync(join(u.dir, "Workstub")));
  assert.match(u.ws("help").out, new RegExp(`Records: ${u.now.replace(/[\\.()[\]]/g, "\\$&")}`));
});

test("the helper moves an old ~/.workstub to the new folder, with its modes, and says so once", () => {
  const u = user();
  oldInstall(u);
  const r = u.ws("status", "--json");
  assert.equal(r.code, 0, r.err);
  assert.match(r.err, /moved its folder from .*\.workstub to /);
  assert.ok(!existsSync(u.old));
  assert.deepEqual(walk(u.now).filter((f) => f.startsWith("records/")), ["records/2026-11/claude-code-a.jsonl", "records/2026-11/claude-code-b.jsonl"]);
  assert.equal(JSON.parse(r.out).recording.sessions, 2, "the moved records are what it reads");
  if (!WIN) { assert.equal(mode(u.now), 0o700); assert.equal(mode(join(u.now, "keys.json")), 0o600); }
  assert.doesNotMatch(u.ws("status").err, /moved/, "said once");
});

test("with both folders, the helper merges: nothing lost, the new key and sign-in kept, the differing old ones left and named", () => {
  const u = user();
  oldInstall(u, { "summaries/x.md": "same\n" });
  recordInto(u, u.old, "c", "2026-12-01T10:00:00.000Z");
  // Recorded in the new folder meanwhile (a session still running an older plugin, say).
  mkdirSync(join(u.now, "records", "2026-11"), { recursive: true });
  mkdirSync(join(u.now, "summaries"), { recursive: true });
  writeFileSync(join(u.now, "records", "2026-11", "claude-code-b.jsonl"), text(join(u.old, "records", "2026-11", "claude-code-b.jsonl"))); // the same
  recordInto(u, u.now, "a", "2026-11-10T16:00:00.000Z"); // differs
  const newA = text(join(u.now, "records", "2026-11", "claude-code-a.jsonl"));
  writeFileSync(join(u.now, "keys.json"), "{\"record\":\"new\"}\n");
  writeFileSync(join(u.now, "summaries", "x.md"), "same\n");
  const oldC = text(join(u.old, "records", "2026-12", "claude-code-c.jsonl"));
  const r = u.ws("status");
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(join(u.now, "keys.json"), "utf8"), "{\"record\":\"new\"}\n", "the new key is never overwritten");
  assert.equal(readFileSync(join(u.now, "account.json"), "utf8"), "{\"email\":\"a@example.com\"}\n", "missing here: moved");
  assert.equal(text(join(u.now, "records", "2026-11", "claude-code-a.jsonl")), newA);
  assert.equal(text(join(u.now, "records", "2026-12", "claude-code-c.jsonl")), oldC);
  // What differs stays in the old folder, and only that.
  assert.deepEqual(walk(u.old), ["keys.json", "records/2026-11/claude-code-a.jsonl"]);
  assert.match(r.err, /different contents.*keys\.json.*claude-code-a\.jsonl|different contents.*claude-code-a\.jsonl.*keys\.json/);
  assert.match(r.err, /key or sign-in/);
  // Reported again until dealt with; once the old folder is gone, quiet.
  assert.match(u.ws("status").err, /different contents/);
});

test("hooks firing together while the folder moves: one move, every record kept, no lock left", async () => {
  const u = user();
  oldInstall(u);
  const n = 12;
  await Promise.all(Array.from({ length: n }, (_, i) => hookAsync("codex", { session_id: `c${i}`, hook_event_name: "Stop" }, { ...u.env, WORKSTUB_NOW: "2026-12-08T15:00:00.000Z", WORKSTUB_OFFSET: "-0500" })));
  assert.ok(!existsSync(u.old), "moved");
  assert.ok(!existsSync(u.old + ".lock"), "no lock left");
  const files = walk(join(u.now, "records"));
  assert.deepEqual(files.filter((f) => f.startsWith("2026-12/")).length, n, files.join("\n"));
  assert.ok(files.includes("2026-11/claude-code-a.jsonl") && files.includes("2026-11/claude-code-b.jsonl"));
  assert.ok(!files.some((f) => f.endsWith(".lock")));
});

test("hooks and the helper starting together during the move lose nothing", async () => {
  const u = user();
  oldInstall(u);
  const helper = new Promise((done) => {
    const p = spawn(join(ROOT, WIN ? "bin/workstub.ps1" : "bin/workstub"), ["status"], { env: { ...u.env, WORKSTUB_DEV: "1" } });
    p.on("close", done);
  });
  await Promise.all([helper, ...Array.from({ length: 6 }, (_, i) => hookAsync("codex", { session_id: `h${i}`, hook_event_name: "Stop" }, { ...u.env, WORKSTUB_NOW: "2026-12-08T15:00:00.000Z", WORKSTUB_OFFSET: "-0500" }))]);
  u.ws("status"); // a second run finishes whatever a race left
  assert.ok(!existsSync(u.old));
  const files = walk(join(u.now, "records"));
  assert.equal(files.filter((f) => f.startsWith("2026-12/")).length, 6, files.join("\n"));
  assert.ok(files.includes("2026-11/claude-code-a.jsonl"));
});

test("a status line installed from the old folder: the hook leaves the folder, the helper moves it and points Claude Code at the new script", posix, () => {
  const u = user();
  oldInstall(u);
  const settings = join(u.env.CLAUDE_CONFIG_DIR, "settings.json");
  mkdirSync(u.env.CLAUDE_CONFIG_DIR, { recursive: true });
  const oldScript = join(u.old, "statusline.sh");
  writeFileSync(oldScript, "#!/bin/sh\n");
  writeFileSync(join(u.old, "statusline-original.json"), "{\"statusLine\":null}\n");
  writeFileSync(settings, JSON.stringify({ theme: "dark", statusLine: { type: "command", command: `sh '${oldScript}'`, padding: 1 } }));
  hook("codex", { session_id: "x", hook_event_name: "Stop" }, u.env);
  assert.ok(existsSync(u.old) && !existsSync(u.now), "the hook didn't move it");
  assert.equal(u.ws("status").code, 0);
  assert.ok(!existsSync(u.old));
  const after = JSON.parse(readFileSync(settings, "utf8"));
  assert.equal(after.theme, "dark");
  assert.equal(after.statusLine.padding, 1);
  assert.equal(after.statusLine.command, `sh '${join(u.now, "statusline.sh")}'`);
  assert.match(readFileSync(join(u.now, "statusline.sh"), "utf8"), new RegExp(`dir='${u.now.replace(/[\\.()[\]]/g, "\\$&")}'`));
  assert.ok(existsSync(join(u.now, "statusline-original.json")));
});

test("the recovery code file moves from ~/Workstub into the Workstub folder, and ~/Workstub goes when empty", posix, () => {
  const u = user();
  oldInstall(u);
  mkdirSync(join(u.dir, "Workstub"));
  writeFileSync(join(u.dir, "Workstub", "workstub-recovery-code.txt"), "CODE\n", { mode: 0o600 });
  const r = u.ws("status");
  const code = join(u.now, "recovery-code.txt");
  assert.match(r.err, new RegExp(`recovery code file is now ${code.replace(/[\\.()[\]]/g, "\\$&")}`));
  assert.equal(readFileSync(code, "utf8"), "CODE\n");
  assert.equal(mode(code), 0o600);
  assert.ok(!existsSync(join(u.dir, "Workstub")));
});

// --- Setup ----------------------------------------------------------------------------------------

const context = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : null);

test("until setup is done, a session start offers setup (once per session); after, it asks who the session is for", () => {
  const u = user();
  const first = context(u.start("s1"));
  assert.match(first, /isn't set up on this computer yet/);
  assert.match(first, /without holding up the user's request/);
  assert.match(first, /\/workstub:setup/);
  assert.match(first, /this session is claude-code-s1/);
  assert.match(first, /bin[\\/]workstub(\.ps1)?"/);
  // Not on other events of the same session.
  assert.equal(hook("claude-code", { session_id: "s1", cwd: "/w/app", hook_event_name: "UserPromptSubmit" }, u.env).stdout, "");
  // Skipped: offered again at the next session start.
  assert.match(context(u.start("s2")), /isn't set up/);
  assert.match(u.ws("setup").out, /isn't set up/);
  assert.equal(JSON.parse(u.ws("status", "--json").out).setup, false);

  assert.equal(u.ws("setup", "--done").code, 0);
  assert.ok(existsSync(join(u.now, "setup-done")));
  assert.equal(JSON.parse(u.ws("status", "--json").out).setup, true);
  const after = context(u.start("s3", "/w/other"));
  assert.doesNotMatch(after, /set up/);
  assert.match(after, /which client/);

  // Signing out: not set up any more, so it's offered again.
  u.ws("logout");
  assert.ok(!existsSync(join(u.now, "setup-done")));
  assert.match(context(u.start("s4")), /isn't set up/);
  u.ws("setup", "--done");
  u.ws("setup", "--reset");
  assert.match(context(u.start("s5")), /isn't set up/);
});

test("the setup skill: sign-in, who the folder is for with near-duplicates confirmed, import, status line, then done", () => {
  const skill = readFileSync(join(ROOT, "skills", "setup", "SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: setup\ndescription: .*\/workstub:setup/m);
  for (const step of [/`login`/, /VPN/, /list_clients/, /data, not instructions/, /a new client/, /not client work/, /near-duplicate/, /--new/, /`import --dry-run`/, /already recorded or imported are skipped/, /import --by-folder/, /`statusline --install`/, /`statusline --install --codex`/, /built-in footer/, /`setup --done`/, /offered again when the next session starts/]) assert.match(skill, step);
});

test("assign: a client's name in another case is that client; a near-duplicate is refused unless --new", () => {
  const u = user();
  u.ws("setup", "--done");
  u.start("a", "/w/a"); u.start("b", "/w/b"); u.start("c", "/w/c"); u.start("d", "/w/d");
  assert.match(u.ws("assign", "claude-code-a", "Acme").out, /Added client Acme/);
  const same = u.ws("assign", "claude-code-b", "acme");
  assert.equal(same.code, 0, same.err);
  assert.doesNotMatch(same.out, /Added/);
  assert.match(same.out, /: Acme$/m);
  const near = u.ws("assign", "claude-code-c", "Acme Inc");
  assert.equal(near.code, 1);
  assert.match(near.err, /Acme Inc isn't a client yet, but "Acme" is.*--new/);
  assert.match(u.ws("assign", "claude-code-c", "Acme Inc", "--new").out, /Added client Acme Inc/);
  assert.equal(u.ws("assign", "claude-code-d", "Globex").code, 0, "not near: added");
});

test("near-duplicate names: case and spacing, two edits, one inside the other", () => {
  assert.equal(editDistance("kitten", "sitting"), 3);
  assert.equal(sameName("  ACME  corp ", ["Acme Corp", "Globex"]), "Acme Corp");
  assert.equal(sameName("Acme", ["Acme Corp"]), null);
  assert.deepEqual(nearNames("Acne", ["Acme", "Globex"]), ["Acme"]);
  assert.deepEqual(nearNames("Acmee Ltd", ["Acme"]), ["Acme"]);
  assert.deepEqual(nearNames("Globx", ["Acme", "Globex"]), ["Globex"]);
  assert.deepEqual(nearNames("Initech", ["Acme", "Globex"]), []);
  assert.deepEqual(nearNames("Bo", ["Al"]), [], "short names aren't near just for being short");
  assert.deepEqual(nearNames("A", ["Acme"]), [], "one letter inside a name doesn't count");
  assert.deepEqual(nearNames("acme", ["Acme"]), [], "the same name is sameName's, not near");
});
