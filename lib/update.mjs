// Staying up to date.
//
// Claude Code updates a plugin by itself when its marketplace has autoUpdate on (off by default
// for third-party marketplaces). `workstub autoupdate --on|--off` sets it on the workstub
// marketplace's entry in <CLAUDE_CONFIG_DIR or ~/.claude>/settings.json, extraKnownMarketplaces
// (https://code.claude.com/docs/en/settings-reference.md#extraknownmarketplaces). The file is
// parsed and everything in it kept; an entry already there (claude plugin marketplace add writes
// one) keeps its source. It is backed up first (settings.json.before-workstub-autoupdate) and
// replaced whole (a new file renamed over it); a file that isn't a JSON object is left alone.
//
// Codex has no plugin auto-update: `workstub update-check` (started in the background by the
// recorder when a Codex session starts, at most once a day) writes the latest release's version
// to latest-release.txt in the Workstub folder (empty when unknown; its time is when it was last
// asked), and the recorder mentions a newer one to the agent. The recorder never uses the network.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { home } from "./store.mjs";
import { netFetch } from "./net.mjs";

export const MARKETPLACE = "workstub";
export const SOURCE = { source: "github", repo: "bureaucrat-ca/workstub" };
const settingsPath = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json");

export class BadSettings extends Error {}

function readSettings(file) {
  if (!existsSync(file)) return { settings: {}, existed: false };
  const text = readFileSync(file, "utf8");
  let settings;
  try { settings = JSON.parse(text); } catch { settings = null; }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new BadSettings(`${file} isn't valid JSON (an object), so it was not changed. Fix it, then try again.`);
  return { settings, existed: true };
}

export function autoUpdateState() {
  const file = settingsPath();
  const { settings } = readSettings(file);
  return { on: settings.extraKnownMarketplaces?.[MARKETPLACE]?.autoUpdate === true, settings: file };
}

export function setAutoUpdate(on) {
  const file = settingsPath();
  const { settings, existed } = readSettings(file);
  const known = settings.extraKnownMarketplaces && typeof settings.extraKnownMarketplaces === "object" ? settings.extraKnownMarketplaces : {};
  const entry = known[MARKETPLACE] && typeof known[MARKETPLACE] === "object" ? known[MARKETPLACE] : null;
  if ((entry?.autoUpdate === true) === on && (entry || !on)) return { changed: false, settings: file };
  const next = { ...settings, extraKnownMarketplaces: { ...known, [MARKETPLACE]: { ...(entry || {}), source: entry?.source ?? SOURCE, autoUpdate: on } } };
  mkdirSync(dirname(file), { recursive: true });
  const backup = `${file}.before-workstub-autoupdate`;
  if (existed) copyFileSync(file, backup);
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", existed ? { mode: statSync(file).mode & 0o777 } : { mode: 0o600 });
  renameSync(tmp, file);
  return { changed: true, settings: file, backup: existed ? backup : null };
}

const DAY = 24 * 3600e3;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const RELEASES = "https://api.github.com/repos/bureaucrat-ca/workstub/releases/latest";
const cachePath = () => join(home(), "latest-release.txt");

// Never fails: the answer, or what was known before.
export async function checkRelease({ now = Date.now() } = {}) {
  const file = cachePath();
  let known = "";
  try { known = readFileSync(file, "utf8").trim(); if (now - statSync(file).mtimeMs < DAY) return { latest: known || null, asked: false }; } catch {}
  let latest = VERSION.test(known) ? known : "";
  try {
    const res = await netFetch(process.env.WORKSTUB_UPDATE_URL || RELEASES, { headers: { "User-Agent": "workstub", Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(10_000) });
    const tag = String((await res.json()).tag_name || "").replace(/^v/, "");
    if (res.ok && VERSION.test(tag)) latest = tag;
  } catch {}
  try { mkdirSync(home(), { recursive: true, mode: 0o700 }); writeFileSync(file, latest ? latest + "\n" : ""); } catch {}
  return { latest: latest || null, asked: true };
}
