// The sync lock (lib/lock.mjs): two syncs on one computer never run at once, and a lock left by
// a sync that crashed or was killed doesn't stop the next one.
import "./tmp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Busy, withLock } from "../lib/lock.mjs";

const lockIn = () => join(mkdtempSync(join(tmpdir(), "ws-lock-")), "sync.lock");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid; // a process that has exited

test("two at once run one after the other", async () => {
  const path = lockIn();
  const log = [];
  const job = (n) => withLock(path, async () => { log.push(`${n} in`); await sleep(80); log.push(`${n} out`); }, { poll: 10 });
  await Promise.all([job(1), job(2)]);
  assert.deepEqual(log.map((l) => l.split(" ")[1]), ["in", "out", "in", "out"]);
  assert.equal(existsSync(path), false, "let go after");
});

test("let go even when the work fails", async () => {
  const path = lockIn();
  await assert.rejects(withLock(path, async () => { throw new Error("boom"); }), /boom/);
  assert.equal(existsSync(path), false);
});

test("a lock held by a live sync makes the next wait, then give up with Busy", async () => {
  const path = lockIn();
  writeFileSync(path, JSON.stringify({ pid: process.pid, host: hostname(), token: "x" }));
  await assert.rejects(withLock(path, async () => {}, { wait: 150, poll: 10 }), Busy);
  assert.equal(existsSync(path), true, "someone else's lock stays");
});

test("a lock left by a process that is gone is taken over", async () => {
  const path = lockIn();
  writeFileSync(path, JSON.stringify({ pid: deadPid(), host: hostname(), token: "x" }));
  let ran = false;
  await withLock(path, async () => { ran = true; }, { wait: 150, poll: 10 });
  assert.equal(ran, true);
});

test("a lock not refreshed for a long time is taken over, whoever wrote it; garbage too", async () => {
  const path = lockIn();
  writeFileSync(path, JSON.stringify({ pid: process.pid, host: "elsewhere", token: "x" }));
  const old = (Date.now() - 10 * 60e3) / 1000;
  utimesSync(path, old, old);
  let ran = 0;
  await withLock(path, async () => { ran++; }, { wait: 150, poll: 10 });
  writeFileSync(path, "not json");
  utimesSync(path, old, old);
  await withLock(path, async () => { ran++; }, { wait: 150, poll: 10 });
  assert.equal(ran, 2);
});
