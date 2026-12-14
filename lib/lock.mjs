// One at a time on this computer: a lock file (`wx` creates it only if it doesn't exist, which is
// atomic) holding who has it { pid, host, token }. Used by workstub sync (sync.lock in the
// Workstub folder), so a sync that read a session's record can't send it after a later sync sent
// more of it. A lock whose process is gone (same computer), or that wasn't refreshed for `stale`
// (the holder touches it every 30 s), is from a sync that crashed or was killed: taken over.
import { randomBytes } from "node:crypto";
import { closeSync, openSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeSync } from "node:fs";
import { hostname } from "node:os";

export class Busy extends Error {}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const read = (path) => { try { return { text: readFileSync(path, "utf8"), mtime: statSync(path).mtimeMs }; } catch { return null; } };

function isStale(held, stale) {
  if (Date.now() - held.mtime > stale) return true;
  let who;
  try { who = JSON.parse(held.text); } catch { return false; } // being written just now
  return who?.host === hostname() && Number.isInteger(who.pid) && !alive(who.pid);
}

function tryTake(path, token) {
  try {
    const fd = openSync(path, "wx", 0o600);
    writeSync(fd, JSON.stringify({ pid: process.pid, host: hostname(), token, at: new Date().toISOString() }));
    closeSync(fd);
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

// Moves a stale lock out of the way. If what was moved isn't the lock judged stale (another
// process took it over in between), it is put back.
function clear(path, held) {
  const aside = `${path}.${randomBytes(4).toString("hex")}`;
  try { renameSync(path, aside); } catch { return; }
  if (read(aside)?.text === held.text) rmSync(aside, { force: true });
  else { try { renameSync(aside, path); } catch {} }
}

export async function withLock(path, fn, { wait = 120e3, stale = 5 * 60e3, poll = 200 } = {}) {
  const token = randomBytes(8).toString("hex");
  const until = Date.now() + wait;
  while (!tryTake(path, token)) {
    const held = read(path);
    if (held && isStale(held, stale)) { clear(path, held); continue; }
    if (Date.now() > until) throw new Busy("Another sync is running on this computer.");
    await new Promise((r) => setTimeout(r, poll));
  }
  const beat = setInterval(() => { try { const t = new Date(); utimesSync(path, t, t); } catch {} }, 30e3);
  beat.unref();
  try {
    return await fn();
  } finally {
    clearInterval(beat);
    // Only our own lock is removed.
    try { if (JSON.parse(readFileSync(path, "utf8")).token === token) rmSync(path, { force: true }); } catch {}
  }
}
