// Where Workstub keeps its files on this computer: records, keys, the sign-in, settings and caches,
// in one folder, the system's standard place for an application's data:
//   macOS    ~/Library/Application Support/Workstub
//   Linux    $XDG_DATA_HOME/workstub (default ~/.local/share/workstub)
//   Windows  %APPDATA%\Workstub
// WORKSTUB_HOME overrides it. Settings aren't split into $XDG_CONFIG_HOME: they are copies of the
// account's (clients, assignments) kept next to the records they describe, and one folder is one
// thing to back up, copy or delete.
//
// Before 0.6.1 it was ~/.workstub (%USERPROFILE%\.workstub). The same rules are in hooks/home.sh
// (the recorder and the sh launcher) and hooks/home.ps1 (Windows): keep the three together.
//   - The folder in use: the new one if it exists or the old one doesn't, else the old one.
//   - Moving: one rename, under a lock (~/.workstub.lock) so hooks firing together move it once.
//     The hooks only rename (and defer while a status line still points into the old folder); the
//     helper (migrate below) also copies across volumes and merges when both exist.
import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";

export function dataHome(env = process.env, platform = process.platform, user = homedir()) {
  if (platform === "darwin") return join(user, "Library", "Application Support", "Workstub");
  if (platform === "win32") return join(env.APPDATA || join(user, "AppData", "Roaming"), "Workstub");
  const xdg = env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : join(user, ".local", "share");
  return join(xdg, "workstub");
}
export const legacyHome = () => join(homedir(), ".workstub");
const isDir = (p) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };

// WORKSTUB_HOME set to the old folder itself (Codex's status line config from before 0.6.1 sets it)
// counts as not set, so that folder still moves.
const override = () => { const h = process.env.WORKSTUB_HOME; return h && h !== legacyHome() ? h : null; };
export function home() {
  const h = override();
  if (h) return h;
  const now = dataHome();
  return existsSync(now) || !isDir(legacyHome()) ? now : legacyHome();
}

const same = (a, b) => { try { return readFileSync(a).equals(readFileSync(b)); } catch { return false; } };
// Never overwritten by the old folder's copy: the newer folder's own key and sign-in win.
const KEEP_NEW = new Set(["keys.json", "account.json"]);

// One file to where it goes: renamed, or across volumes copied, checked and then removed, with
// its mode and times.
function moveFile(from, to) {
  try { renameSync(from, to); return; } catch (e) { if (e.code !== "EXDEV") throw e; }
  const st = statSync(from);
  copyFileSync(from, to);
  chmodSync(to, st.mode & 0o777);
  utimesSync(to, st.atime, st.mtime);
  if (!same(from, to)) { rmSync(to, { force: true }); throw new Error(`copying ${from} didn't give the same file`); }
  rmSync(from);
}

// Everything in `from` that `to` lacks goes there; a file in both with the same bytes is dropped;
// one in both that differs stays where it was and is reported (the one in `to` is used).
function mergeInto(from, to, conflicts, base = from) {
  mkdirSync(to, { recursive: true, mode: statSync(from).mode & 0o777 });
  for (const name of readdirSync(from)) {
    const a = join(from, name), b = join(to, name);
    const st = lstatSync(a);
    if (st.isDirectory()) { mergeInto(a, b, conflicts, base); continue; }
    if (!existsSync(b)) { moveFile(a, b); continue; }
    if (same(a, b)) { rmSync(a); continue; }
    conflicts.push(relative(base, a));
  }
  try { rmdirSync(from); } catch {}
}

// The lock the hooks use too: a file only one process can create. One left by a crashed run is
// taken over after a minute.
function locked(path, fn) {
  let fd;
  for (let i = 0; i < 2 && fd === undefined; i++) {
    try { fd = openSync(path, "wx", 0o600); }
    catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { if (Date.now() - statSync(path).mtimeMs > 60_000) { rmSync(path, { force: true }); continue; } } catch { continue; }
      return null;
    }
  }
  if (fd === undefined) return null;
  try { return fn(); } finally { closeSync(fd); rmSync(path, { force: true }); }
}

// Run by the helper at every start. Returns what happened, for the helper to say:
// { moved: { from, to }, conflicts: [files left in the old folder], code: new recovery code path }.
export function migrate() {
  const out = {};
  if (override()) return out;
  const old = legacyHome(), now = dataHome();
  if (isDir(old)) {
    mkdirSync(dirname(now), { recursive: true });
    const r = locked(`${old}.lock`, () => {
      if (!isDir(old)) return null;
      if (!existsSync(now)) {
        try { renameSync(old, now); return { conflicts: [] }; } catch (e) { if (e.code !== "EXDEV") throw e; }
      }
      const conflicts = [];
      mergeInto(old, now, conflicts);
      return { conflicts };
    });
    if (r) {
      out.moved = { from: old, to: now };
      out.conflicts = r.conflicts;
      try { chmodSync(now, 0o700); } catch {}
    }
  }
  if (!out.moved && isDir(old) && existsSync(now)) out.conflicts = leftovers(old);
  // Moved by a hook or the launcher (hooks/home.sh, home.ps1), which can't say so: said now.
  const note = join(now, "moved-from");
  if (existsSync(note)) {
    if (!out.moved) out.moved = { from: readFileSync(note, "utf8").trim() || old, to: now };
    rmSync(note, { force: true });
  }
  // The recovery code file used to go to ~/Workstub, a folder for documents made on the computer;
  // documents are made on the account now, so it goes in the Workstub folder.
  const oldCode = join(homedir(), "Workstub", "workstub-recovery-code.txt"), code = recoveryCodePath();
  if (existsSync(oldCode)) {
    if (!existsSync(code)) { mkdirSync(dirname(code), { recursive: true, mode: 0o700 }); moveFile(oldCode, code); chmodSync(code, 0o600); out.code = code; }
    else if (same(oldCode, code)) rmSync(oldCode);
    try { rmdirSync(dirname(oldCode)); } catch {}
  }
  return out;
}
export const recoveryCodePath = () => join(home(), "recovery-code.txt");

function leftovers(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (isDir(p)) leftovers(p, base, out); else out.push(relative(base, p));
  }
  return out;
}

// What the helper says about it, once per move; leftovers each time, until they are dealt with.
export function migrationNote(r) {
  const notes = [];
  if (r.moved) notes.push(`Workstub moved its folder from ${r.moved.from} to ${r.moved.to}.`);
  if (r.conflicts?.length) {
    const kept = r.conflicts.filter((f) => KEEP_NEW.has(f));
    notes.push(`Some files were in both ${legacyHome()} and ${dataHome()} with different contents; Workstub uses the ones in ${dataHome()} and left the others where they were: ${r.conflicts.join(", ")}.${kept.length ? ` ${kept.join(" and ")} hold${kept.length === 1 ? "s" : ""} a key or sign-in: if the old one was the one in use, sign in again or enter your recovery code (workstub key --use).` : ""}`);
  }
  if (r.code) notes.push(`Your recovery code file is now ${r.code} (only you can read it).`);
  return notes.join("\n");
}
