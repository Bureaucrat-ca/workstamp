// How tests run the recorder and the CLI on this system. On Windows the recorder is
// hooks/record.ps1 under Windows PowerShell 5.1 and the CLI is bin/workstub.ps1; elsewhere
// hooks/record.sh and the sh launcher bin/workstub (both run bin/workstub.mjs with WORKSTUB_DEV=1).
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const WIN = process.platform === "win32";
const RECORD_SH = join(ROOT, "hooks", "record.sh");
const RECORD_PS1 = join(ROOT, "hooks", "record.ps1");
const PS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];

const works = (cmd, args) => { try { return spawnSync(cmd, args, { stdio: "ignore", timeout: 30_000 }).status === 0; } catch { return false; } };
const pwsh = process.env.WORKSTUB_PWSH || (works("pwsh", ["-NoProfile", "-Command", "exit 0"]) ? "pwsh" : null);
const gitBash = WIN && works("sh", ["-c", "command -v awk"]);
// CI has PowerShell 7 everywhere, and so does the CI-parity run (tests/ci): without it there the
// record.ps1 tests would be skipped and a broken record.ps1 would pass.
if (process.env.CI && !pwsh) throw new Error("PowerShell 7 (pwsh) is missing: record.ps1 can't be tested");

// The command a hooks file gives for an agent, as the agent would run it.
function manifest(file, agent, shell) {
  const h = JSON.parse(readFileSync(join(ROOT, "hooks", file), "utf8")).hooks.PostToolUse[0].hooks[0];
  const command = (shell === "sh" ? h.command : h.commandWindows || h.command).replaceAll("${CLAUDE_PLUGIN_ROOT}", ROOT.replace(/[\\/]$/, ""));
  void agent;
  return command;
}

// The background catch-up (workstub import) is off unless a test turns it on (WORKSTUB_NO_CATCHUP:
// ""): each hook would start one, a helper process that slows every test after it.
const exec = (cmd, args, input, env, cwd) => spawnSync(cmd, args, { input, cwd, env: { ...process.env, WORKSTUB_NO_CATCHUP: "1", ...env }, encoding: "utf8", timeout: 60_000 });
const plugin = { CLAUDE_PLUGIN_ROOT: ROOT.replace(/[\\/]$/, ""), PLUGIN_ROOT: ROOT.replace(/[\\/]$/, "") };
// Codex runs a hook in PowerShell as -Command <command> plus these lines (codex-rs hooks command_runner).
const CODEX_TAIL = "\nif ($?) { exit 0 }\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\nexit 1";

// CI splits the Windows run by shell: WORKSTUB_RECORDERS="Git Bash" (or "PowerShell 7", or a
// recorder's full name) keeps only the recorders and PowerShells it names. Unset: all of them.
const only = process.env.WORKSTUB_RECORDERS;
const kept = (name) => !only || name.includes(only) || only.includes(name);

// The PowerShells here: Windows PowerShell 5.1 on Windows, and PowerShell 7 where installed.
export const powershells = () => [...(WIN ? [["Windows PowerShell 5.1", "powershell.exe"]] : []), ...(pwsh ? [["PowerShell 7", pwsh]] : [])].filter(([label]) => kept(label));

// Every way the recorder runs on this system: { name, run(agent, input, env) -> spawnSync result }.
export function recorders() {
  const list = [];
  if (!WIN) {
    list.push({ name: "record.sh", run: (agent, input, env, cwd) => exec("sh", [RECORD_SH, agent], input, env, cwd) });
    list.push({ name: "hook commands under sh", run: (agent, input, env, cwd) => exec("sh", ["-c", manifest(agent === "codex" ? "codex-hooks.json" : "claude-hooks.json", agent, "sh")], input, { ...env, ...plugin }, cwd) });
  }
  if (gitBash) list.push({ name: "record.sh under Git Bash", run: (agent, input, env, cwd) => exec("sh", [RECORD_SH.replaceAll("\\", "/"), agent], input, env, cwd) });
  for (const [label, exe] of powershells()) {
    list.push({ name: `record.ps1 under ${label}`, run: (agent, input, env, cwd) => exec(exe, [...PS, "-File", RECORD_PS1, agent], input, env, cwd) });
    if (WIN) list.push({
      name: `hook commands under ${label}`,
      run: (agent, input, env, cwd) => agent === "codex"
        ? exec(exe, ["-NoProfile", "-Command", manifest("codex-hooks.json", agent, "ps") + CODEX_TAIL], input, { ...env, ...plugin }, cwd)
        : exec(exe, ["-NoProfile", "-Command", manifest("claude-hooks.json", agent, "ps")], input, { ...env, ...plugin }, cwd),
    });
  }
  return list.filter((r) => kept(r.name));
}

// The recorder the other tests use: the one this system's agents run. No catch-up here either: it
// downloaded the released helper (109 MB) into the folder of every test that had set one up.
const main = () => (WIN ? ["powershell.exe", [...PS, "-File", RECORD_PS1]] : ["sh", [RECORD_SH]]);
export function hook(agent, payload, env = process.env) {
  const [cmd, args] = main();
  return spawnSync(cmd, [...args, agent], { input: typeof payload === "string" ? payload : JSON.stringify(payload), env: { WORKSTUB_NO_CATCHUP: "1", ...env }, encoding: "utf8" });
}
export function hookAsync(agent, payload, env = process.env) {
  const [cmd, args] = main();
  return new Promise((done) => {
    const p = spawn(cmd, [...args, agent], { env: { WORKSTUB_NO_CATCHUP: "1", ...env } });
    p.on("close", done);
    p.stdin.end(typeof payload === "string" ? payload : JSON.stringify(payload));
  });
}

// The CLI through its launcher: workstub(args, { cwd, env }).
export function workstub(args, { cwd, env = process.env, input } = {}) {
  const [cmd, pre] = WIN ? ["powershell.exe", [...PS, "-File", join(ROOT, "bin", "workstub.ps1")]] : [join(ROOT, "bin", "workstub"), []];
  return spawnSync(cmd, [...pre, ...args], { cwd, env: { ...env, WORKSTUB_DEV: "1" }, input, encoding: "utf8", timeout: 60_000 });
}

// The computer's UTC offset as the recorder reads it (-0500): `date +%z` follows TZ, while
// PowerShell on Windows reads the system's time zone whatever TZ says.
export function systemOffset() {
  const env = { ...process.env };
  if (WIN) delete env.TZ;
  const m = Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(-new Date().getTimezoneOffset()))"], { env, encoding: "utf8" }).stdout);
  const a = Math.abs(m);
  return `${m < 0 ? "-" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}${String(a % 60).padStart(2, "0")}`;
}

// A stand-in for the helper's binary (WORKSTUB_BIN) that writes the folder it was started in,
// and its arguments, to <dir>/ran.txt: where the launcher and the recorder run the helper from.
// It also leaves its arguments in `workstub-ran-here` in that folder, for paths cmd's %CD% can't
// spell (non-ASCII names in the console's code page, 8.3 short names).
export function fakeBinary(dir) {
  const out = join(dir, "ran.txt");
  if (WIN) {
    const p = join(dir, "fake-workstub.cmd");
    writeFileSync(p, `@echo off\r\n>>"${out}" echo %CD% %*\r\n>>workstub-ran-here echo %*\r\n`);
    return { path: p, out };
  }
  const p = join(dir, "fake-workstub");
  writeFileSync(p, `#!/bin/sh\necho "$(pwd -P) $*" >> '${out}'\necho "$*" >> workstub-ran-here\n`);
  chmodSync(p, 0o755);
  return { path: p, out };
}
