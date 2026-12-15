// The status line: one short line of today's and this cycle's work, for Claude Code's statusLine
// and Codex's footer (lib/codex-statusline.mjs prints the same cached line).
//
//   Written on sync (lib/sync.mjs), from the account's /v1/earnings, this computer's own clients
//     only (lib/scope.mjs): <home>/statusline*.txt
//     (with amounts, hidden as ••••, and with today at 0 for when the day has changed) and statusline.day,
//     and statusline-clients.tsv: the same four lines for each client alone, "-none" (not client work: no figures)
//     and "-unassigned" (a session with no client: its hours only).
//   Claude Code's script shows the line of the current session's client (its session id and folder
//     on stdin, looked up in places.tsv as lib/book.mjs: clientFor does: the session's choice, its
//     folder's rule, this computer's answer); with no client, the unassigned row. With a session
//     and no row for it, nothing from Workstub (your own line only); the whole line only with no session.
//     The session's current task (workstub task: the last task line in its record, read by the
//     script, at most 40 bytes) follows the client's name: "Radium · Fix tax rounding · Today 2 h".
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
import { onlyClients } from "./earnings.mjs";
import plugin from "../.claude-plugin/plugin.json" with { type: "json" };

// The helper's version, as the plugin's launcher picks it (bin/workstub).
export const VERSION = plugin.version;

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
  // An amount only when it is what the hours come to: none if a client with hours has no rate
  // (a fixed-fee client has its fee: lib/earnings.mjs).
  const priced = (hours) => e.hidden || !e.clients.some((c) => !c.rate && c.billing !== "fixed" && hours(c) > 0);
  const money = (pick, hours) => {
    if (!priced(hours)) return "";
    const parts = e.totals.filter((t) => pick(t) != null || hide || e.hidden).filter((t) => hide || e.hidden || pick(t)).map((t) => (hide || e.hidden ? HIDDEN : moneyText(pick(t), t.currency)));
    return parts.length ? ` · ${parts.join(" + ")}` : "";
  };
  const today = todayGone ? "Today 0 h" : `Today ${h(e.totals.reduce((a, t) => a + t.today.billable, 0))}${money((t) => t.today.amount, (c) => c.today?.billable || 0)}`;
  const cycles = [...new Set(e.clients.map((c) => `${c.cycle.kind}|${c.cycle.from}|${c.cycle.to}`))];
  const name = cycles.length === 1 ? cycleName(e.clients[0].cycle, { brief: true }) : "Cycle";
  const unbilled = money((t) => t.cycle.unbilled, (c) => c.cycle?.billable || 0);
  // One client with a cap: its cycle's hours out of it ("Dec 26/30 h").
  const max = e.clients.length === 1 ? e.clients[0].cycle?.max : null;
  const hours = e.totals.reduce((a, t) => a + t.cycle.billable, 0);
  return `${today} │ ${name} ${max > 0 ? `${Number(hours.toFixed(1))}/${Number(max)} h` : h(hours)}${unbilled ? `${unbilled} unbilled` : ""}`;
}

// The line for one client alone, its name first (kept short); for not client work, today's hours.
const short = (n) => (n.length > 16 ? n.slice(0, 15) + "…" : n);
export function clientRows(e) {
  const variants = [{}, { hide: true }, { todayGone: true }, { hide: true, todayGone: true }];
  const rows = (e.clients || []).filter((c) => CURRENCY.test(c?.currency) && typeof c.client === "string" && c.today && c.cycle).map((c) => {
    // A client with no rate has no unbilled amount: still its own line, hours only.
    const one = { ...e, clients: [c], totals: [{ currency: c.currency, today: { billable: c.today.billable || 0, amount: c.today.amount }, cycle: { billable: c.cycle.billable || 0, unbilled: c.cycle.unbilled?.amount } }] };
    const name = printable(c.client).replace(/\t/g, " ");
    return [name, ...variants.map((o) => `${short(name)} · ${lineOf(one, o)}`)];
  });
  // Not client work: no client's figures.
  rows.push(["-none", "Not client work", "Not client work", "Not client work", "Not client work"]);
  // A session with no client yet (or on a computer with several): only its own kind of hours.
  const loose = `Unassigned · Today ${h(e.unassigned?.today || 0)}`;
  rows.push(["-unassigned", loose, loose, "Unassigned · Today 0 h", "Unassigned · Today 0 h"]);
  return rows.map((r) => r.join("\t") + "\n").join("");
}

// One file per line, so the script only has to cat one: with amounts or hidden, today or (the
// cache is from another day) with today at 0.
const FILES = { line: "statusline.txt", hidden: "statusline-hidden.txt", stale: "statusline-stale.txt", staleHidden: "statusline-stale-hidden.txt", day: "statusline.day" };
const at = (k) => join(home(), FILES[k]);

// Only this computer's own clients (lib/scope.mjs): the clients it held after its last sync. Before
// its first sync with this version (nothing held yet), the figures as they come.
export function saveCache(all) {
  const held = readJson(join(home(), "sync.json"), {}).held?.clients;
  const earnings = held ? onlyClients(all, new Set(held)) : all;
  mkdirSync(home(), { recursive: true });
  writeFileSync(at("line"), lineOf(earnings) + "\n");
  writeFileSync(at("hidden"), lineOf(earnings, { hide: true }) + "\n");
  writeFileSync(at("stale"), lineOf(earnings, { todayGone: true }) + "\n");
  writeFileSync(at("staleHidden"), lineOf(earnings, { hide: true, todayGone: true }) + "\n");
  writeFileSync(join(home(), "statusline-clients.tsv"), clientRows(earnings));
  // A status line installed by an older version gets this version's script.
  if (existsSync(originalPath())) writeScript();
  writeFileSync(at("day"), (/^\d{4}-\d\d-\d\d$/.test(earnings.today) ? earnings.today : "") + "\n");
  writeFileSync(join(home(), "statusline.version"), VERSION + "\n");
}

// After a plugin update, the cache and script an older helper wrote, rewritten by this one: at a
// session start (the recorder's background describe --check). earnings: the account's, fetched
// only when the cache is from another version (never when it matches), and only once there is a
// cache (signed in). Fails quietly: the next session start tries again.
export async function refreshIfUpdated(earnings) {
  if (!existsSync(at("day"))) return false;
  let was = "";
  try { was = readFileSync(join(home(), "statusline.version"), "utf8").trim(); } catch {}
  if (was === VERSION) return false;
  if (existsSync(originalPath())) writeScript();
  try { saveCache(await earnings()); } catch { return false; }
  return true;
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
if [ "$(cat "$dir/statusline.day" 2>/dev/null)" = "$(date +%Y-%m-%d)" ]; then f=statusline$hidden.txt; col=2; else f=statusline-stale$hidden.txt; col=4; fi
[ -n "$hidden" ] && col=$((col + 1))
# The current session's client: its own choice, its folder's rule, else this computer's answer.
flat=$(printf '%s' "$input" | tr '\\n\\r' '  ')
sid=$(printf '%s' "$flat" | sed -n 's/.*"session_id" *: *"\\([^"]*\\)".*/\\1/p')
cwd=$(printf '%s' "$flat" | sed -n 's/.*"cwd" *: *"\\([^"]*\\)".*/\\1/p' | sed 's/\\\\\\\\/\\\\/g')
place=-
if [ -n "$cwd" ]; then
  place=$(printf '%s' "$cwd" | { if command -v sha256sum >/dev/null 2>&1; then sha256sum; elif command -v shasum >/dev/null 2>&1; then shasum -a 256; else openssl dgst -sha256 -r; fi; } 2>/dev/null | cut -c1-16)
fi
who=$(awk -F '\\t' -v s="claude-code-$sid" -v p="$place" '$1 == s { a = $2 } $1 == p { b = $2 } $1 == "computer" { c = $2 } END { if (a != "") print a; else if (b != "") print b; else print c }' "$dir/places.tsv" 2>/dev/null)
# The session's current task (workstub task): the last task line in its record, at most 40 bytes
# (cut at a space), shown after the client's name.
task=
if [ -n "$sid" ]; then
  safe=$(printf '%s' "$sid" | tr -c 'A-Za-z0-9_.-' '_' | cut -c1-120)
  task=$(cat "$dir"/records/*/"claude-code-$safe.jsonl" 2>/dev/null | LC_ALL=C awk '/"ev":"task"/ { l = $0 } END { i = index(l, "\\"task\\":\\""); if (!i) exit; s = substr(l, i + 8); o = ""; while (s != "") { c = substr(s, 1, 1); if (c == "\\\\") { o = o substr(s, 2, 1); s = substr(s, 3); continue } if (c == "\\"") break; o = o c; s = substr(s, 2) } gsub(/[\\001-\\037]/, "", o); if (length(o) > 40) { o = substr(o, 1, 40); if (match(o, / [^ ]*$/) && RSTART > 1) o = substr(o, 1, RSTART - 1); else sub(/[\\200-\\377]+$/, "", o); sub(/[ ,;:.]+$/, "", o); o = o "…" } print o }')
fi
ours=
# A session with no client (or several): its unassigned hours only. No session: every client's.
[ -n "$sid" ] && case $who in ''|-several) who=-unassigned ;; esac
case $who in '') ;; *) ours=$(awk -F '\\t' -v w="$who" -v n="$col" '$1 == w { print $n; exit }' "$dir/statusline-clients.tsv" 2>/dev/null) ;; esac
# With a session, its row or nothing from Workstub (never every client's figures); the whole line
# only with no session.
if [ -n "$ours" ]; then
  [ -n "$task" ] && ours=$(T=$task O=$ours LC_ALL=C awk 'BEGIN { o = ENVIRON["O"]; i = index(o, " · "); print i ? substr(o, 1, i - 1) " · " ENVIRON["T"] substr(o, i) : o " · " ENVIRON["T"] }')
elif [ -z "$sid" ]; then
  ours=$(cat "$dir/$f" 2>/dev/null)
fi
[ -n "$ours" ] || [ -f "$dir/statusline.day" ] || ours='${NONE}'
if [ -f "$dir/statusline-original.cmd" ]; then
  theirs=$(printf '%s' "$input" | sh -c "$(cat "$dir/statusline-original.cmd")" 2>/dev/null)
  if [ -n "$theirs" ]; then
    if [ -n "$ours" ]; then printf '%s │ %s\\n' "$theirs" "$ours"; else printf '%s\\n' "$theirs"; fi
    exit 0
  fi
fi
[ -n "$ours" ] && printf '%s\\n' "$ours"
exit 0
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
$fresh = $day -and $day.Trim() -eq (Get-Date -Format 'yyyy-MM-dd')
$f = if ($fresh) { "statusline$hidden.txt" } else { "statusline-stale$hidden.txt" }
$col = 3; if ($fresh) { $col = 1 }; if ($hidden) { $col++ }
# The current session's client: its own choice, its folder's rule, else this computer's answer.
$sid = ''; $cwd = ''
try { $j = $in | ConvertFrom-Json; if ($j.session_id) { $sid = [string]$j.session_id }; if ($j.cwd) { $cwd = [string]$j.cwd } } catch {}
$who = ''
$tsv = Join-Path $dir 'places.tsv'
if (Test-Path $tsv) {
  $place = '-'
  if ($cwd) { $sha = [Security.Cryptography.SHA256]::Create(); $place = (-join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($cwd)) | ForEach-Object { $_.ToString('x2') })).Substring(0, 16) }
  $a = ''; $b = ''; $c = ''
  foreach ($l in [IO.File]::ReadAllLines($tsv)) {
    $p = $l.Split([char]9)
    if ($p.Count -lt 2) { continue }
    if ($p[0] -ceq ('claude-code-' + $sid)) { $a = $p[1] }
    if ($p[0] -ceq $place) { $b = $p[1] }
    if ($p[0] -ceq 'computer') { $c = $p[1] }
  }
  $who = if ($a) { $a } elseif ($b) { $b } else { $c }
}
# The session's current task (workstub task): the last task line in its record, at most 40 bytes
# (cut at a space), shown after the client's name. As the sh script does, on bytes.
$task = ''
if ($sid) {
  $safe = [regex]::Replace($sid, '[^A-Za-z0-9_.-]', '_'); if ($safe.Length -gt 120) { $safe = $safe.Substring(0, 120) }
  $L1 = [Text.Encoding]::GetEncoding(28591)
  $recs = Join-Path $dir 'records'
  $last = ''
  if (Test-Path $recs) { foreach ($m in (Get-ChildItem -Directory $recs | Sort-Object Name)) { $f2 = Join-Path $m.FullName ('claude-code-' + $safe + '.jsonl'); if (Test-Path $f2) { foreach ($l in $L1.GetString([IO.File]::ReadAllBytes($f2)).Split([char]10)) { if ($l.Contains('"ev":"task"')) { $last = $l } } } } }
  $i = $last.IndexOf('"task":"')
  if ($i -ge 0) {
    $sb = [Text.StringBuilder]::new(); $j = $i + 8
    while ($j -lt $last.Length) { $c = $last[$j]; if ($c -eq [char]92) { if ($j + 1 -lt $last.Length) { [void]$sb.Append($last[$j + 1]) }; $j += 2; continue }; if ($c -eq [char]34) { break }; [void]$sb.Append($c); $j++ }
    $o = [regex]::Replace($sb.ToString(), '[\\x01-\\x1f]', '')
    if ($o.Length -gt 40) {
      $o = $o.Substring(0, 40)
      $sp = $o.LastIndexOf(' ')
      if ($sp -gt 0) { $o = $o.Substring(0, $sp) } else { $o = [regex]::Replace($o, '[\\x80-\\xff]+$', '') }
      $o = [regex]::Replace($o, '[ ,;:.]+$', '') + $L1.GetString([byte[]](0xE2, 0x80, 0xA6))
    }
    $task = [Text.Encoding]::UTF8.GetString($L1.GetBytes($o))
  }
}
$ours = ''
$ct = Join-Path $dir 'statusline-clients.tsv'
if ($sid -and (-not $who -or $who -ceq '-several')) { $who = '-unassigned' }
if ($who -and (Test-Path $ct)) {
  foreach ($l in [IO.File]::ReadAllLines($ct)) { $p = $l.Split([char]9); if ($p[0] -ceq $who -and $p.Count -gt $col) { $ours = $p[$col]; break } }
}
# With a session, its row or nothing from Workstub (never every client's figures); the whole line
# only with no session.
if ($ours) {
  if ($task) { $i = $ours.IndexOf(' · '); $ours = if ($i -ge 0) { $ours.Substring(0, $i) + ' · ' + $task + $ours.Substring($i) } else { $ours + ' · ' + $task } }
} elseif (-not $sid) {
  $ours = Get-Content -Raw -Encoding UTF8 -ErrorAction SilentlyContinue (Join-Path $dir $f)
}
$ours = if ($ours) { $ours.Trim() } elseif ($day) { '' } else { '${NONE}' }
$orig = Join-Path $dir 'statusline-original.cmd'
if (Test-Path $orig) {
  $theirs = (($in | cmd /d /c (Get-Content -Raw $orig)) -join "\n").Trim()
  if ($theirs) { if ($ours) { Write-Output "$theirs │ $ours" } else { Write-Output $theirs }; exit 0 }
}
if ($ours) { Write-Output $ours }
`;
}

// The scripts as written (tests run them on systems other than their own).
export const scripts = () => ({ sh: script(), ps1: psScript() });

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
