# Where Workstub keeps its files, for the Windows recorder (hooks/record.ps1) and launcher
# (bin/workstub.ps1), which load this file and call WsHome. The rules are lib/home.mjs's (read it
# first); hooks/home.sh is the same for sh. Keep the three together.
#   Home  the folder in use: $env:WORKSTUB_HOME, else New if it exists or Old doesn't, else Old
#   New   %APPDATA%\Workstub (under PowerShell 7 elsewhere: as lib/home.mjs on that system)
#   Old   %USERPROFILE%\.workstub, where versions before 0.6.1 kept it
# Old is renamed to New first if New doesn't exist yet, under a lock (the same file hooks/home.sh
# and the helper use), and not while a status line still points into it: the helper moves that
# one, and copies across volumes. A move leaves moved-from, for the helper to tell the user.
# Never fails: anything goes wrong and the folder stays.
# Keep this file ASCII: Windows PowerShell reads scripts without a BOM as the ANSI code page.
function WsHome {
  $win = [IO.Path]::DirectorySeparatorChar -eq '\'
  $user = if ($win -and $env:USERPROFILE) { $env:USERPROFILE } elseif ($env:HOME) { $env:HOME } else { [Environment]::GetFolderPath('UserProfile') }
  if ($win) {
    $base = if ($env:APPDATA) { $env:APPDATA } else { [IO.Path]::Combine([IO.Path]::Combine($user, 'AppData'), 'Roaming') }
    $new = [IO.Path]::Combine($base, 'Workstub')
  } elseif ($IsMacOS) {
    $new = [IO.Path]::Combine([IO.Path]::Combine([IO.Path]::Combine($user, 'Library'), 'Application Support'), 'Workstub')
  } else {
    $x = $env:XDG_DATA_HOME
    if (-not ($x -and $x.StartsWith('/'))) { $x = [IO.Path]::Combine([IO.Path]::Combine($user, '.local'), 'share') }
    $new = [IO.Path]::Combine($x, 'workstub')
  }
  $old = [IO.Path]::Combine($user, '.workstub')
  $r = @{ New = $new; Old = $old; Home = $new }
  # WORKSTUB_HOME set to the old folder (Codex's status line config from before 0.6.1) counts as unset.
  if ($env:WORKSTUB_HOME -and $env:WORKSTUB_HOME -ne $old) { $r.Home = $env:WORKSTUB_HOME; return $r }
  $isOld = { [IO.Directory]::Exists($old) -and -not ([IO.File]::GetAttributes($old) -band [IO.FileAttributes]::ReparsePoint) }
  $exists = { param($p) [IO.Directory]::Exists($p) -or [IO.File]::Exists($p) }
  try {
    if ((& $isOld) -and -not (& $exists $new) -and -not [IO.File]::Exists([IO.Path]::Combine($old, 'statusline-original.json')) -and -not [IO.File]::Exists([IO.Path]::Combine($old, 'codex-statusline.json'))) {
      $lock = $old + '.lock'
      $got = $false
      for ($i = 0; $i -lt 30 -and -not $got; $i++) {
        try { ([IO.File]::Open($lock, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)).Close(); $got = $true }
        catch {
          # A lock left by a crashed hook is taken over after a minute; otherwise wait up to 3 seconds.
          try { if ([IO.File]::GetLastWriteTimeUtc($lock) -lt [DateTime]::UtcNow.AddMinutes(-1)) { [IO.File]::Delete($lock); continue } } catch {}
          [Threading.Thread]::Sleep(100)
        }
      }
      if ($got) {
        try {
          if ((& $isOld) -and -not (& $exists $new)) {
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($new))
            # A rename; across volumes it throws, and the helper copies it instead.
            try { [IO.Directory]::Move($old, $new); [IO.File]::WriteAllText([IO.Path]::Combine($new, 'moved-from'), $old + "`n") } catch {}
          }
        } finally { try { [IO.File]::Delete($lock) } catch {} }
      }
    }
  } catch {}
  $r.Home = if ((& $exists $new) -or -not (& $isOld)) { $new } else { $old }
  try { if (-not (& $exists $r.Home)) { [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($r.Home)) } } catch {}
  return $r
}
