// The status line: one short line of today's and this cycle's work, for Claude Code's statusLine
// and Codex's footer (lib/codex-statusline.mjs prints the same cached line).
//
//   Written on sync (lib/sync.mjs), from the account's /v1/earnings: <home>/statusline*.txt
//     (with amounts, hidden as ••••, and with today at 0 for when the day has changed) and statusline.day.
//   Printed without the network: `workstub statusline`, or the script --install points Claude Code
//   at (<home>/statusline.sh; statusline.ps1 on Windows), which reads the cache in plain sh (or Windows PowerShell), so a refresh costs nothing.
//
// --install adds it to <CLAUDE_CONFIG_DIR or ~/.claude>/settings.json. An existing statusLine is
// kept: it is saved (<home>/statusline-original.json) and the script runs its command with the
// same input, then adds Workstub's segment. settings.json is backed up first. --uninstall puts the
// original statusLine back exactly (or none, if there was none).
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { home, readJson, writeJson } from "./store.mjs";
import { HIDDEN, cycleName, moneyText } from "./earnings-text.mjs";

const WIN = process.platform === "win32";
const scriptPath = () => join(home(), WIN ? "statusline.ps1" : "statusline.sh");
const originalPath = () => join(home(), "statusline-original.json");
const settingsPath = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json");
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const h = (n) => `${Number(n.toFixed(1))} h`;

// "Today 3.2 h · $320.00 │ Dec 41.5 h · $4,150.00 unbilled"; currencies joined with " + ".
// todayGone: the cache is from another day, so today's part is 0 until the next sync.
// The figures come from the account, which other programs can write: only 3-letter currencies
// count, and no control or invisible formatting character (a terminal escape) is ever printed.
const CURRENCY = /^[A-Z]{3}$/;
const printable = (s) => String(s).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "");
export function lineOf(e, opts) { return printable(rawLine({ ...e, totals: (e.totals || []).filter((t) => CURRENCY.test(t?.currency)) }, opts)); }
function rawLine(e, { hide = false, todayGone = false } = {}) {
  if (!e.clients.length) return "Workstub: no clients yet";
  const money = (pick) => {
    const parts = e.totals.filter((t) => pick(t) != null || hide || e.hidden).filter((t) => hide || e.hidden || pick(t)).map((t) => (hide || e.hidden ? HIDDEN : moneyText(pick(t), t.currency)));
    return parts.length ? ` · ${parts.join(" + ")}` : "";
  };
  const today = todayGone ? "Today 0 h" : `Today ${h(e.totals.reduce((a, t) => a + t.today.billable, 0))}${money((t) => t.today.amount)}`;
  const cycles = [...new Set(e.clients.map((c) => `${c.cycle.kind}|${c.cycle.from}|${c.cycle.to}`))];
  const name = cycles.length === 1 ? cycleName(e.clients[0].cycle, { brief: true }) : "Cycle";
  const unbilled = money((t) => t.cycle.unbilled);
  return `${today} │ ${name} ${h(e.totals.reduce((a, t) => a + t.cycle.billable, 0))}${unbilled ? `${unbilled} unbilled` : ""}`;
}

// One file per line, so the script only has to cat one: with amounts or hidden, today or (the
// cache is from another day) with today at 0.
const FILES = { line: "statusline.txt", hidden: "statusline-hidden.txt", stale: "statusline-stale.txt", staleHidden: "statusline-stale-hidden.txt", day: "statusline.day" };
const at = (k) => join(home(), FILES[k]);

export function saveCache(earnings) {
  mkdirSync(home(), { recursive: true });
  writeFileSync(at("line"), lineOf(earnings) + "\n");
  writeFileSync(at("hidden"), lineOf(earnings, { hide: true }) + "\n");
  writeFileSync(at("stale"), lineOf(earnings, { todayGone: true }) + "\n");
  writeFileSync(at("staleHidden"), lineOf(earnings, { hide: true, todayGone: true }) + "\n");
  writeFileSync(at("day"), (/^\d{4}-\d\d-\d\d$/.test(earnings.today) ? earnings.today : "") + "\n");
}

const NONE = "Workstub: sign in to see your hours";
// The line to print, from the cache only.
export function printLine({ hide = process.env.WORKSTUB_HIDE_AMOUNTS === "1", now = new Date() } = {}) {
  const read = (k) => { try { return printable(readFileSync(at(k), "utf8").trim()); } catch { return ""; } };
  const day = read("day");
  if (!day) return NONE;
  const gone = day !== localDay(now);
  return read(gone ? (hide ? "staleHidden" : "stale") : hide ? "hidden" : "line") || NONE;
}

// The script Claude Code runs. Plain sh reading the cache, so a refresh costs nothing; the
// original status line (if any) runs first with the same input. WORKSTUB_HIDE_AMOUNTS=1 hides.
function script() {
  const dir = home().replace(/'/g, "'\\''");
  return `#!/bin/sh
# Workstub's status line, added by: workstub statusline --install (remove with --uninstall).
# Prints your own status line, if you had one, then Workstub's segment, read from files the
# background sync writes: it never uses the network.
dir='${dir}'
input=$(cat)
hidden=; [ "$WORKSTUB_HIDE_AMOUNTS" = 1 ] && hidden=-hidden
if [ "$(cat "$dir/statusline.day" 2>/dev/null)" = "$(date +%Y-%m-%d)" ]; then f=statusline$hidden.txt; else f=statusline-stale$hidden.txt; fi
ours=$(cat "$dir/$f" 2>/dev/null)
[ -n "$ours" ] || ours='${NONE}'
if [ -f "$dir/statusline-original.cmd" ]; then
  theirs=$(printf '%s' "$input" | sh -c "$(cat "$dir/statusline-original.cmd")" 2>/dev/null)
  [ -n "$theirs" ] && { printf '%s │ %s\\n' "$theirs" "$ours"; exit 0; }
fi
printf '%s\\n' "$ours"
`;
}

// The same for native Windows, in Windows PowerShell 5.1 (no sh there); the original runs with cmd.
function psScript() {
  const dir = home().replace(/'/g, "''");
  return `# Workstub's status line, added by: workstub statusline --install (remove with --uninstall).
# Prints your own status line, if you had one, then Workstub's segment, read from files the
# background sync writes: it never uses the network.
$dir = '${dir}'
$in = [Console]::In.ReadToEnd()
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$hidden = if ($env:WORKSTUB_HIDE_AMOUNTS -eq '1') { '-hidden' } else { '' }
$day = Get-Content -Raw -ErrorAction SilentlyContinue (Join-Path $dir 'statusline.day')
$f = if ($day -and $day.Trim() -eq (Get-Date -Format 'yyyy-MM-dd')) { "statusline$hidden.txt" } else { "statusline-stale$hidden.txt" }
$ours = Get-Content -Raw -Encoding UTF8 -ErrorAction SilentlyContinue (Join-Path $dir $f)
$ours = if ($ours) { $ours.Trim() } else { '${NONE}' }
$orig = Join-Path $dir 'statusline-original.cmd'
if (Test-Path $orig) {
  $theirs = (($in | cmd /d /c (Get-Content -Raw $orig)) -join "\n").Trim()
  if ($theirs) { Write-Output "$theirs │ $ours"; exit 0 }
}
Write-Output $ours
`;
}

const quote = (p) => `'${p.replace(/'/g, "'\\''")}'`;

const commandLine = () => (WIN ? `powershell -NoProfile -ExecutionPolicy Bypass -File "${scriptPath()}"` : `sh ${quote(scriptPath())}`);
const writeScript = () => { writeFileSync(scriptPath(), WIN ? "\ufeff" + psScript() : script()); if (!WIN) chmodSync(scriptPath(), 0o755); }; // a BOM: PowerShell 5.1 reads it as UTF-8

export function install() {
  const file = settingsPath();
  const settings = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const ours = settings.statusLine?.command?.includes(scriptPath());
  if (ours) return { already: true, settings: file };
  if (existsSync(file)) copyFileSync(file, `${file}.before-workstub`);
  mkdirSync(home(), { recursive: true });
  writeJson(originalPath(), { statusLine: settings.statusLine ?? null });
  rmSync(join(home(), "statusline-original.cmd"), { force: true });
  if (settings.statusLine?.type === "command" && settings.statusLine.command) writeFileSync(join(home(), "statusline-original.cmd"), settings.statusLine.command);
  writeScript();
  const next = { ...settings, statusLine: { type: "command", command: commandLine(), ...(settings.statusLine?.padding != null ? { padding: settings.statusLine.padding } : {}) } };
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
  return { wrapped: settings.statusLine?.command || null, backup: existsSync(`${file}.before-workstub`) ? `${file}.before-workstub` : null, settings: file };
}

export function uninstall() {
  const file = settingsPath();
  const saved = readJson(originalPath(), null);
  if (!saved || !existsSync(file)) return { removed: false };
  const settings = JSON.parse(readFileSync(file, "utf8"));
  const { statusLine, ...rest } = settings;
  const next = saved.statusLine == null ? rest : { ...rest, statusLine: saved.statusLine };
  writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
  for (const f of [originalPath(), scriptPath(), join(home(), "statusline-original.cmd")]) rmSync(f, { force: true });
  return { removed: true, restored: saved.statusLine };
}

// After the Workstub folder moved (lib/home.mjs), a status line installed from the old one points
// Claude Code at a script that is gone: it is written again in the new folder (its saved original
// moved along) and settings.json points there. Nothing else in settings.json changes.
export function repoint(oldHome) {
  const file = settingsPath();
  const settings = readJson(file, null);
  const old = join(oldHome, WIN ? "statusline.ps1" : "statusline.sh");
  if (!settings?.statusLine?.command?.includes(old)) return false;
  writeScript();
  writeFileSync(file, JSON.stringify({ ...settings, statusLine: { ...settings.statusLine, command: commandLine() } }, null, 2) + "\n");
  return true;
}
