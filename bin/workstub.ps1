# Runs workstub on Windows without Node or sh: bin/workstub for PowerShell. On first use,
# downloads the standalone binary from the GitHub release matching .claude-plugin/plugin.json,
# checks its sha256 against the plugin's own bin\SHA256SUMS (never the release's: its files can
# be replaced), keeps it in <Workstub folder>\bin (hooks/home.ps1) and runs it.
#   powershell -NoProfile -ExecutionPolicy Bypass -File workstub.ps1 <command> [options]
#   WORKSTUB_BIN=C:\path\to\binary   run that binary instead (tests, dev)
#   WORKSTUB_DEV=1                   run bin/workstub.mjs with node, if node is installed
#   WORKSTUB_RELEASES_URL=http://127.0.0.1:<port>   tests only: the releases from this computer
#                                    (tests/launcher-windows.test.mjs); the sums are checked the same
# Keep this file ASCII: Windows PowerShell reads scripts without a BOM as the ANSI code page.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Die([string]$msg) { [Console]::Error.WriteLine("workstub: $msg"); exit 1 }

# One argument as Windows programs read it (CommandLineToArgvW): quoted, with backslashes
# before quotes doubled.
function Quote([string]$a) {
  if ($a.Length -and $a -notmatch '[\s"]') { return $a }
  $out = '"'; $bs = 0
  foreach ($c in $a.ToCharArray()) {
    if ($c -eq '\') { $bs++; continue }
    if ($c -eq '"') { $out += ('\' * (2 * $bs + 1)) + '"' } else { $out += ('\' * $bs) + $c }
    $bs = 0
  }
  return $out + ('\' * (2 * $bs)) + '"'
}

# Runs a program with this console's own input and output (so its UTF-8 output reaches the
# caller byte for byte) and ends with its exit code.
function Run([string]$exe, [string[]]$pre, [string[]]$rest) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = (@(@($pre) + @($rest)) | ForEach-Object { Quote $_ }) -join ' '
  $psi.UseShellExecute = $false
  $psi.WorkingDirectory = $root
  $p = [Diagnostics.Process]::Start($psi)
  $p.WaitForExit()
  exit $p.ExitCode
}

$here = $PSScriptRoot
# Where this launcher is, for what the helper sets up to run it later (Codex's status line).
$env:WORKSTUB_LAUNCHER = Join-Path $here 'workstub.ps1'
$argv = [string[]]@($args)

# The helper never starts in the caller's folder (the agent's project, which someone else may have
# written): it runs in the Workstub folder, and is told where it was called from for paths given
# on the command line (key --save <file>).
$env:WORKSTUB_CWD = (Get-Location).ProviderPath
# The Workstub folder (hooks/home.ps1), moved from %USERPROFILE%\.workstub first if it's still there.
# The binary is kept in the new folder even when the old one is still in use: the helper moves it.
. ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Split-Path $here -Parent) 'hooks\home.ps1'))))
$ws = WsHome
$root = if ($ws.Home -eq $ws.Old) { $ws.New } else { $ws.Home }
[void](New-Item -ItemType Directory -Force -Path $root)
Set-Location -LiteralPath $root
[Environment]::CurrentDirectory = $root

if ($env:WORKSTUB_BIN) { Run $env:WORKSTUB_BIN @() $argv }
if ($env:WORKSTUB_DEV -eq '1') {
  $node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($node) { Run $node.Source @((Join-Path $here 'workstub.mjs')) $argv }
}

$manifest = Join-Path (Split-Path $here -Parent) '.claude-plugin\plugin.json'
$version = $null
if (Test-Path -LiteralPath $manifest) {
  $m = [regex]::Match([IO.File]::ReadAllText($manifest), '"version"\s*:\s*"([^"]*)"')
  if ($m.Success) { $version = $m.Groups[1].Value }
}
if (-not $version) { Die "can't read the version from $manifest" }

# 64-bit Intel/AMD; Windows on Arm runs it too, emulated.
$cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($cpu -ne 'AMD64' -and $cpu -ne 'ARM64') { Die "only 64-bit Windows is supported (this is $cpu)" }

$dir = Join-Path $root 'bin'
$bin = Join-Path $dir "workstub-$version.exe"
# The versions of the binaries here, oldest first.
function Versions {
  @(Get-ChildItem -ErrorAction SilentlyContinue -LiteralPath $dir -Filter 'workstub-*.exe' | ForEach-Object {
    $m = [regex]::Match($_.Name, '^workstub-(\d+(\.\d+){1,3})\.exe$')
    if ($m.Success) { [version]$m.Groups[1].Value }
  } | Sort-Object)
}

# A newer helper here (an update's, which a newer launcher downloaded) runs instead of this
# version's: an agent session keeps the plugin it started with, and two helpers count hours their
# own ways. Nothing of this version's is downloaded then.
if (-not $env:WORKSTUB_FETCH_ONLY) {
  $newest = Versions | Select-Object -Last 1
  if ($newest -and $newest -gt [version]$version) { Run (Join-Path $dir "workstub-$newest.exe") @() $argv }
}

if (-not (Test-Path -LiteralPath $bin)) {
  $name = 'workstub-windows-x64.exe'
  $base = "https://github.com/bureaucrat-ca/workstub/releases/download/v$version"
  if ($env:WORKSTUB_RELEASES_URL -match '^http://127\.0\.0\.1:\d+$') { $base = "$($env:WORKSTUB_RELEASES_URL)/v$version" }
  # The sums ship with the plugin, for exactly the binaries of its version (docs/helper-design.md).
  $sumsFile = Join-Path $here 'SHA256SUMS'
  function SumOf($n) {
    if (Test-Path -LiteralPath $sumsFile) {
      foreach ($line in [IO.File]::ReadAllText($sumsFile) -split "`n") {
        $f = $line.Trim() -split '\s+'
        if ($f.Count -ge 2 -and ($f[1] -ceq $n -or $f[1] -ceq "*$n")) { return $f[0].ToLowerInvariant() }
      }
    }
    return $null
  }
  function Sha256Of($path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $s = [IO.File]::OpenRead($path)
    try { return [BitConverter]::ToString($sha.ComputeHash($s)).Replace('-', '').ToLowerInvariant() } finally { $s.Close() }
  }
  $want = SumOf $name
  if (-not $want) { Die "no checksum for $name in $sumsFile" }
  # The compressed binary (about 40% of the size), when the sums vouch for it.
  $wantGz = SumOf "$name.gz"
  # After an update, the newest binary already here (another version's) runs at once, and this
  # version's downloads in the background (this launcher again, WORKSTUB_FETCH_ONLY=1, in its own
  # hidden process): on a slow link the download can take many minutes, and no hook's sync should
  # wait for it.
  $fetchOnly = [bool]$env:WORKSTUB_FETCH_ONLY
  if (-not $fetchOnly) {
    $have = Versions | Select-Object -Last 1
    if ($have) {
      $env:WORKSTUB_FETCH_ONLY = '1'
      try {
        $self = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
        Start-Process -FilePath $self -WindowStyle Hidden -WorkingDirectory $root -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Quote (Join-Path $here 'workstub.ps1'))) | Out-Null
      } catch {}
      Remove-Item Env:WORKSTUB_FETCH_ONLY -ErrorAction SilentlyContinue
      Run (Join-Path $dir "workstub-$have.exe") @() $argv
    }
  }
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  [void](New-Item -ItemType Directory -Force -Path $dir)
  $tmp = Join-Path $dir ".$name.$PID"
  # One download at a time: every hook and command starts this launcher, and all but the first
  # wait for its download; a background download leaves it to the one already going. A mutex is
  # released by Windows when its holder dies (abandoned: ours).
  $mutex = New-Object Threading.Mutex($false, "Local\workstub-download-$version")
  $got = $true
  try { $got = $mutex.WaitOne($(if ($fetchOnly) { 0 } else { -1 })) } catch [Threading.AbandonedMutexException] {}
  if (-not $got) { $mutex.Dispose(); exit 0 }
  try {
    if (-not (Test-Path -LiteralPath $bin)) {
      $web = New-Object System.Net.WebClient
      if ($wantGz) {
        try { $web.DownloadFile("$base/$name.gz", "$tmp.gz") } catch { Die "couldn't download $base/$name.gz" }
        if ((Sha256Of "$tmp.gz") -cne $wantGz) { Die "checksum mismatch for $base/$name.gz; not running it" }
        $in = [IO.File]::OpenRead("$tmp.gz"); $out = [IO.File]::Create($tmp)
        try { $gz = New-Object IO.Compression.GZipStream($in, [IO.Compression.CompressionMode]::Decompress); $gz.CopyTo($out) } finally { $out.Close(); $in.Close() }
      } else {
        try { $web.DownloadFile("$base/$name", $tmp) } catch { Die "couldn't download $base/$name" }
      }
      if ((Sha256Of $tmp) -cne $want) { Die "checksum mismatch for $base/$name; not running it" }
      Move-Item -Force -LiteralPath $tmp -Destination $bin
      # This version's is in place: older versions' binaries go (never a newer one, which another
      # plugin on this computer may be using; one still running stays until the next update).
      foreach ($v in Versions) {
        if ($v -ge [version]$version) { break }
        try { Remove-Item -Force -LiteralPath (Join-Path $dir "workstub-$v.exe") } catch {}
      }
    }
  } finally {
    foreach ($t in @($tmp, "$tmp.gz")) { if (Test-Path -LiteralPath $t) { Remove-Item -Force -LiteralPath $t } }
    $mutex.ReleaseMutex(); $mutex.Dispose()
  }
  if ($fetchOnly) { exit 0 }
}

Run $bin @() $argv
