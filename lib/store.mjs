// Records on disk: ~/.workstub/records/YYYY-MM/<agent>-<session>.jsonl, one event per line.
// Each session file is its own hash chain, written by one hook process at a time per session,
// so concurrent sessions never share a file.
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const home = () => process.env.WORKSTUB_HOME || join(homedir(), ".workstub");
export const GENESIS = "0".repeat(64);

// Stable JSON: keys sorted, so the hash never depends on property order.
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export const hashEvent = (prev, event) => createHash("sha256").update(prev + canonical(event)).digest("hex");

const safe = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120);

export function sessionFile(agent, session, t) {
  const month = new Date(t).toISOString().slice(0, 7);
  return join(home(), "records", month, `${safe(agent)}-${safe(session)}.jsonl`);
}

// A session that spans a month boundary stays in the file where it started.
function findSessionFile(agent, session, t) {
  const name = `${safe(agent)}-${safe(session)}.jsonl`;
  const dir = join(home(), "records");
  if (existsSync(dir)) {
    for (const month of readdirSync(dir).sort().reverse()) {
      const p = join(dir, month, name);
      if (existsSync(p)) return p;
    }
  }
  return sessionFile(agent, session, t);
}

export function readLines(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}

export function append(event) {
  const path = findSessionFile(event.agent, event.session, event.t);
  mkdirSync(join(path, ".."), { recursive: true });
  const lines = readLines(path);
  const prev = lines.length ? lines[lines.length - 1].h : GENESIS;
  const line = { ...event, prev, h: hashEvent(prev, event) };
  appendFileSync(path, JSON.stringify(line) + "\n");
  return { path, line };
}

// Every record file; fromMonth ("2026-11"): only sessions that started in that month or later.
export function allSessions({ fromMonth } = {}) {
  const dir = join(home(), "records");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const month of readdirSync(dir).sort()) {
    if (fromMonth && month < fromMonth) continue;
    for (const f of readdirSync(join(dir, month)).sort()) {
      if (f.endsWith(".jsonl")) out.push(join(dir, month, f));
    }
  }
  return out;
}

export function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
}

// Folders Workstub makes are its owner's only (0700): ~/.workstub holds keys and the sign-in.
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
}

// A secret (keys.json, account.json): readable by its owner only, and never seen half-written or
// with wider rights, even for a moment: written to a new 0600 file, then renamed over the old one.
export const writeSecret = (path, value) => writeSecretText(path, JSON.stringify(value, null, 2) + "\n");
export function writeSecretText(path, text) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } finally { rmSync(tmp, { force: true }); }
}

export const SECRETS = ["keys.json", "account.json"];
// Run by the helper on every start: closes the folder and the secrets an older version (or the
// recorder, before it set its umask) left readable by others.
export function secureHome() {
  const h = home();
  try { mkdirSync(h, { recursive: true, mode: 0o700 }); chmodSync(h, 0o700); } catch {}
  for (const f of SECRETS) { try { chmodSync(join(h, f), 0o600); } catch {} }
}
