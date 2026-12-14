// Codex's status line: today's and this cycle's hours and earnings in Codex's footer, the same
// line Claude Code's status line prints (lib/earnings-text.mjs: lineOf).
//
// Codex has no status line command. Its footer can show a resource that a tool of a local (stdio)
// MCP server advertises, behind an experimental feature flag (codex-rs 0.177: features/src/lib.rs
// `tui_extensions_statusline`; config/src/types.rs `tui.status_line_provider`;
// tui/src/statusline_provider/inventory.rs takes only servers without an HTTP origin, so the
// hosted server at workstub.dev/mcp can't be one). Codex reads the resource about once a second
// (tui/src/chatwidget/statusline_reader.rs), with no way to answer "unchanged" or to ask for less.
//
// So the helper is that server (`workstub statusline --mcp`): each read prints the line from the
// files the background sync keeps (lib/statusline.mjs), which costs two small file reads and no
// network; the folder, model and thread name Codex attaches to each read stay in this process.
// While Codex is open, the figures are asked of the account at most every REFRESH, across all of
// this computer's Codex windows and syncs, so edits made in the app or on another computer show.
//
// `workstub statusline --install --codex` turns it on in <CODEX_HOME or ~/.codex>/config.toml;
// --uninstall puts the file back as it was. Nothing else in the file changes: no TOML is parsed
// and written back, so comments, order and the built-in `status_line` items stay byte for byte;
// each line added is marked as Workstub's. A line already setting one of the keys is swapped for
// Workstub's and kept (<home>/codex-statusline.json, lib/home.mjs) to be put back. While it is on, Codex
// shows Workstub's line instead of its built-in items.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { home, readJson, writeJson } from "./store.mjs";
import { printLine, saveCache } from "./statusline.mjs";
import { account, accountToken, call } from "./account.mjs";

export const MARK = "# added by Workstub";
export const SERVER = "workstub_statusline";
export const TOOL = "statusline";
export const URI = "ui://workstub/statusline";
export const REFRESH = 5 * 60_000;
const WIN = process.platform === "win32";
const configPath = () => join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml");
const statePath = () => join(home(), "codex-statusline.json");
const shimPath = () => join(home(), WIN ? "codex-statusline.ps1" : "codex-statusline.sh");
const toml = (s) => JSON.stringify(s); // a TOML basic string: same escapes as JSON for these
// Codex starts MCP servers with only a few variables (codex-rs rmcp-client/src/utils.rs); these
// ones the helper reads are passed on when set.
const PASS = ["WORKSTUB_HIDE_AMOUNTS", "WORKSTUB_API", "WORKSTUB_PUBLIC_KEY", "WORKSTUB_DEV", "WORKSTUB_BIN"];

const settings = () => [
  { table: "features", key: "tui_extensions_statusline", value: "true" },
  { table: "tui", key: "status_line_provider", value: `{ server = ${toml(SERVER)}, tool = ${toml(TOOL)} }` },
  ...Object.entries({
    command: toml(WIN ? "powershell" : "sh"),
    args: `[${(WIN ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", shimPath()] : [shimPath()]).map(toml).join(", ")}]`,
    env: `{ WORKSTUB_HOME = ${toml(home())} }`,
    env_vars: `[${PASS.map(toml).join(", ")}]`,
  }).map(([key, value]) => ({ table: `mcp_servers.${SERVER}`, key, value })),
];

// Each line's role: a table header ("[name]", name without quotes or spaces), a key ("name" or
// "table.name" dotted) or neither. Lines inside multi-line strings and arrays are neither.
export function scan(lines) {
  let depth = 0, multi = null;
  return lines.map((line) => {
    const start = depth === 0 && !multi;
    let i = 0;
    while (i < line.length) {
      if (multi) { const end = line.indexOf(multi, i); if (end < 0) break; i = end + 3; multi = null; continue; }
      const c = line[i];
      if (c === "#") break;
      if (line.startsWith('"""', i) || line.startsWith("'''", i)) { multi = line.slice(i, i + 3); i += 3; continue; }
      if (c === '"' || c === "'") { i++; while (i < line.length && line[i] !== c) i += c === '"' && line[i] === "\\" ? 2 : 1; i++; continue; }
      if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") depth = Math.max(0, depth - 1);
      i++;
    }
    if (!start) return {};
    const header = /^\s*\[\s*([^\[\]]+?)\s*\]\s*(#.*)?$/.exec(line);
    if (header) { depth = 0; return { table: header[1].replace(/["'\s]/g, "") }; }
    const key = /^\s*([A-Za-z0-9_\-."' ]+?)\s*=/.exec(line);
    return key ? { key: key[1].replace(/["'\s]/g, "") } : {};
  });
}

// Where `table.key` is set ({ at, dotted }), else where its table's last line is ({ end }; with
// dotted, a top-level `table.x = ...` line: such a table can't be opened again with [table]), or
// { inline } when the table is an inline table at the top.
function find(lines, table, key) {
  const roles = scan(lines);
  let current = "", end, dotted = false;
  for (let i = 0; i < lines.length; i++) {
    const r = roles[i];
    if (r.table !== undefined) { current = r.table; if (current === table && end === undefined) end = i; continue; }
    if (current === table && end !== undefined && !dotted && lines[i].trim() !== "") end = i;
    if (!r.key) continue;
    if ((current === table && r.key === key) || (current === "" && r.key === `${table}.${key}`)) return { at: i, dotted: current === "" };
    if (current === "" && (r.key === table || table.startsWith(`${r.key}.`))) return { inline: i };
    if (current === "" && r.key.startsWith(`${table}.`)) { end = i; dotted = true; }
  }
  return { end, dotted };
}

const ours = (line) => line.trimEnd().endsWith(MARK);
const read = (file) => {
  const text = existsSync(file) ? readFileSync(file, "utf8") : null;
  return { text, eol: text?.includes("\r\n") ? "\r\n" : "\n", lines: (text ?? "").split("\n").map((l) => l.replace(/\r$/, "")) };
};

// The script Codex starts: the plugin's launcher if it's still where it was (it moves when the
// plugin is updated), else the newest helper binary on this computer.
function shim() {
  const launcher = process.env.WORKSTUB_LAUNCHER || "";
  if (WIN) {
    const q = (s) => `'${s.replace(/'/g, "''")}'`;
    return `# Workstub's status line for Codex, added by: workstub statusline --install --codex (remove with
# --uninstall --codex). Codex runs it as a local MCP server that reads what the background sync keeps.
$launcher = ${q(launcher)}
if ($launcher -and (Test-Path -LiteralPath $launcher)) { $exe = 'powershell.exe'; $pre = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $launcher) }
else {
  $bin = Get-ChildItem -ErrorAction SilentlyContinue (Join-Path ${q(home())} 'bin') -Filter 'workstub-*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $bin) { exit 1 }
  $exe = $bin.FullName; $pre = @()
}
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $exe
$psi.Arguments = (@($pre | ForEach-Object { '"' + $_ + '"' }) + @('statusline', '--mcp')) -join ' '
$psi.UseShellExecute = $false
$p = [Diagnostics.Process]::Start($psi)
$p.WaitForExit()
exit $p.ExitCode
`;
  }
  const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
  return `#!/bin/sh
# Workstub's status line for Codex, added by: workstub statusline --install --codex (remove with
# --uninstall --codex). Codex runs it as a local MCP server that reads what the background sync keeps.
launcher=${q(launcher)}
[ -n "$launcher" ] && [ -f "$launcher" ] && exec sh "$launcher" statusline --mcp
bin=$(ls -t ${q(home())}/bin/workstub-* 2>/dev/null | head -n 1)
[ -n "$bin" ] && exec "$bin" statusline --mcp
exit 1
`;
}

export function installCodex() {
  const file = configPath();
  const { text, eol, lines } = read(file);
  if (lines.some(ours)) return { already: true, config: file };
  const state = { created: text == null, replaced: {}, added: [], newline: false };
  for (const { table, key, value } of settings()) {
    const where = find(lines, table, key);
    if (where.inline !== undefined) throw new Error(`${file} sets ${lines[where.inline].split("=")[0].trim()} as an inline table, so Workstub can't add ${table}.${key} = ${value}; add it by hand.`);
    if (where.at !== undefined) {
      state.replaced[`${table}.${key}`] = lines[where.at];
      lines[where.at] = `${where.dotted ? `${table}.` : ""}${key} = ${value} ${MARK}`;
    } else if (where.end !== undefined) {
      lines.splice(where.end + 1, 0, `${where.dotted ? `${table}.` : ""}${key} = ${value} ${MARK}`);
    } else {
      // A new table at the end, after a blank line (and a newline, if the file had no last one).
      if (lines.at(-1) === "") lines.pop(); else if (lines.length && text) state.newline = true;
      const gap = lines.length > 0 && lines.at(-1).trim() !== "";
      if (gap) lines.push("");
      lines.push(`[${table}] ${MARK}`, `${key} = ${value} ${MARK}`, "");
      state.added.push({ table, gap });
    }
  }
  mkdirSync(home(), { recursive: true });
  writeFileSync(shimPath(), WIN ? "﻿" + shim() : shim());
  if (!WIN) chmodSync(shimPath(), 0o755);
  writeJson(statePath(), state);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.join(eol));
  return { config: file, replaced: Object.keys(state.replaced).map((k) => k.split(".").pop()) };
}

export function uninstallCodex() {
  const file = configPath();
  const state = readJson(statePath(), null);
  if (!state || !existsSync(file)) return { removed: false };
  const { eol, lines } = read(file);
  // Workstub's settings: the user's own lines back, or removed. A line changed since (Codex's
  // /statusline picker rewrites status_line_provider) is the user's now, and stays.
  for (const { table, key } of settings()) {
    const { at } = find(lines, table, key);
    if (at === undefined || !ours(lines[at])) continue;
    const was = state.replaced[`${table}.${key}`];
    if (was != null) lines[at] = was;
    else lines.splice(at, 1);
  }
  // Workstub's tables, if nothing else was put in them since; the blank line before them too.
  for (const { table, gap } of [...state.added].reverse()) {
    const i = lines.findIndex((l) => ours(l) && scan([l])[0].table === table);
    if (i < 0) continue;
    const roles = scan(lines);
    let end = i + 1;
    while (end < lines.length && roles[end].table === undefined) end++;
    if (lines.slice(i + 1, end).some((l) => l.trim() !== "")) { lines[i] = lines[i].slice(0, lines[i].lastIndexOf(MARK)).trimEnd(); continue; }
    // At the end of the file, the table's trailing blank lines go too (the last newline stays).
    const last = end === lines.length;
    const from = gap && i > 0 && lines[i - 1].trim() === "" ? i - 1 : i;
    lines.splice(from, (last ? end : i + 1) - from);
    if (last) lines.push("");
  }
  let out = lines.join(eol);
  if (state.newline && out.endsWith(eol)) out = out.slice(0, -eol.length);
  if (state.created && out.trim() === "") rmSync(file);
  else writeFileSync(file, out);
  rmSync(statePath(), { force: true });
  rmSync(shimPath(), { force: true });
  return { removed: true, config: file };
}

// The figures from the account, if no Codex window or sync here has had them for REFRESH. A file's
// time is the claim, so several Codex windows ask once between them; failures wait as long.
const age = (f) => { try { return statSync(join(home(), f)).mtimeMs; } catch { return 0; } };
async function refresh(now) {
  if (!account().session || now - Math.max(age("statusline.day"), age("statusline.refresh")) < REFRESH) return;
  writeFileSync(join(home(), "statusline.refresh"), "");
  try { saveCache(await call("GET", "/v1/earnings", null, await accountToken())); } catch {}
}

// The MCP server Codex starts (stdio, one JSON-RPC message per line): one tool advertising the
// status line resource (codex-rs tui/src/statusline_provider/descriptor.rs: `openai/ui`
// entrypoints), and the resource itself as Codex reads it: exactly one text content with the
// advertised URI, application/json, and a UI tree as text, for which a JSON string will do
// (tui/src/chatwidget/statusline_reader/resource.rs).
export function serve({ input = process.stdin, output = process.stdout, now = Date.now } = {}) {
  const line = () => { refresh(now()).catch(() => {}); return printLine(); };
  const tool = {
    name: TOOL, title: "Workstub hours",
    description: "Today's and this billing cycle's hours and unbilled amount in one short line, as Codex's status line shows it, from this computer's last sync.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: URI }] } },
  };
  const answer = {
    initialize: (p) => ({ protocolVersion: p?.protocolVersion || "2025-06-18", capabilities: { tools: {}, resources: {} }, serverInfo: { name: SERVER, title: "Workstub status line", version: "1.0.0" } }),
    ping: () => ({}),
    "tools/list": () => ({ tools: [tool] }),
    "tools/call": (p) => { if (p?.name !== TOOL) throw new Error(`No tool ${p?.name}`); return { content: [{ type: "text", text: line() }] }; },
    "resources/list": () => ({ resources: [{ uri: URI, name: TOOL, title: "Workstub hours", mimeType: "application/json" }] }),
    "resources/read": (p) => { if (p?.uri !== URI) throw new Error(`No resource ${p?.uri}`); return { contents: [{ uri: URI, mimeType: "application/json", text: JSON.stringify(line()) }] }; },
  };
  const send = (m) => output.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  const lines = createInterface({ input });
  lines.on("line", (text) => {
    let m;
    try { m = JSON.parse(text); } catch { return send({ id: null, error: { code: -32700, message: "Parse error" } }); }
    if (m?.id === undefined || m.id === null) return; // a notification
    const fn = answer[m.method];
    if (!fn) return send({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
    try { send({ id: m.id, result: fn(m.params) }); } catch (e) { send({ id: m.id, error: { code: -32602, message: e.message } }); }
  });
  return new Promise((done) => lines.on("close", done));
}

// After the Workstub folder moved (lib/home.mjs): Workstub's lines name the old folder (the shim's
// path, WORKSTUB_HOME), so they are taken out and added again from the new one. The user's own
// lines are put back and replaced the same way as by hand.
export function repointCodex(oldHome) {
  const { lines } = read(configPath());
  const old = toml(oldHome).slice(1, -1);
  if (!lines.some((l) => ours(l) && l.includes(old))) return false;
  uninstallCodex();
  installCodex();
  return true;
}
