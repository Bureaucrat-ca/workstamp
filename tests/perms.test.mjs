// ~/.workstub holds the record key, the device's signing key and the sign-in session: only its
// owner may read it. (POSIX modes; Windows keeps the user profile's own access rules.)
import "./tmp.mjs";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { WIN, hook, workstub } from "./recorders.mjs";

const mode = (p) => statSync(p).mode & 0o777;
let dir, home;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "ws-perms-")); home = join(dir, "home"); process.env.WORKSTUB_HOME = home; process.env.WORKSTUB_API = "http://127.0.0.1:9"; });
const opts = { skip: WIN && "POSIX modes" };

test("the recorder makes the Workstub folder for its owner only", opts, () => {
  hook("claude-code", { session_id: "p", cwd: "/w", hook_event_name: "SessionStart" }, { ...process.env, WORKSTUB_HOME: home });
  assert.equal(mode(home), 0o700);
});

test("secrets are written for their owner only", opts, async () => {
  const { saveAccount } = await import("../lib/account.mjs");
  const { device, recordKey } = await import("../lib/keys.mjs");
  saveAccount({ email: "a@example.com", session: "s" });
  device(); recordKey({ make: true });
  assert.equal(mode(join(home, "account.json")), 0o600);
  assert.equal(mode(join(home, "keys.json")), 0o600);
  assert.equal(mode(home), 0o700);
});

test("an older install's open folder and secrets are closed on the next run", opts, () => {
  mkdirSync(home, { recursive: true });
  chmodSync(home, 0o755);
  for (const f of ["keys.json", "account.json"]) { writeFileSync(join(home, f), "{}\n"); chmodSync(join(home, f), 0o644); }
  const r = workstub(["status"], { cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(mode(home), 0o700);
  assert.equal(mode(join(home, "keys.json")), 0o600);
  assert.equal(mode(join(home, "account.json")), 0o600);
});
