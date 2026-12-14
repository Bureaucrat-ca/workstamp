# Where Workstub keeps its files, for the recorder (hooks/record.sh) and the sh launcher
# (bin/workstub), which source this file and run ws_home. The rules are lib/home.mjs's (read it
# first); hooks/home.ps1 is the same for Windows. Keep the three together.
#   $home    the folder in use: $WORKSTUB_HOME, else the new folder if it exists or the old one
#            doesn't, else the old one
#   $ws_new  macOS ~/Library/Application Support/Workstub, Linux ${XDG_DATA_HOME:-~/.local/share}/workstub,
#            Windows (Git Bash) %APPDATA%\Workstub
#   $ws_old  ~/.workstub (%USERPROFILE%\.workstub), where versions before 0.6.1 kept it
# The old folder is moved first if the new one doesn't exist yet: renamed under a lock, so hooks
# firing together move it once (across volumes: copied, checked and removed). Not while a status
# line still points into it: the helper moves that one and points the status line at the new place.
# Never fails: anything goes wrong and the folder stays where it was.

ws_home() {
  ws_user=$HOME
  case $(uname -s 2>/dev/null) in
    Darwin) ws_new="$HOME/Library/Application Support/Workstub" ;;
    MINGW* | MSYS* | CYGWIN*)
      [ -n "${USERPROFILE:-}" ] && ws_user=$(cygpath -u "$USERPROFILE" 2>/dev/null || printf '%s' "$USERPROFILE")
      if [ -n "${APPDATA:-}" ]; then ws_new=$(cygpath -u "$APPDATA" 2>/dev/null || printf '%s' "$APPDATA")/Workstub
      else ws_new=$ws_user/AppData/Roaming/Workstub; fi ;;
    *) case ${XDG_DATA_HOME:-} in /*) ws_new=$XDG_DATA_HOME/workstub ;; *) ws_new=$HOME/.local/share/workstub ;; esac ;;
  esac
  ws_old=$ws_user/.workstub
  # WORKSTUB_HOME set to the old folder (Codex's status line config from before 0.6.1) counts as unset.
  if [ -n "${WORKSTUB_HOME:-}" ] && [ "$WORKSTUB_HOME" != "$ws_old" ]; then home=$WORKSTUB_HOME; return 0; fi
  if ws_is_old && [ ! -e "$ws_new" ] && [ ! -f "$ws_old/statusline-original.json" ] && [ ! -f "$ws_old/codex-statusline.json" ]; then
    ws_move
  fi
  if [ -e "$ws_new" ] || ! ws_is_old; then home=$ws_new; else home=$ws_old; fi
  # Folders above it that don't exist yet (~/.local/share) are made the usual way, not 0700.
  [ -e "$home" ] || (umask 022 && mkdir -p "$(dirname "$home")") 2>/dev/null
  return 0
}

ws_is_old() { [ -d "$ws_old" ] && [ ! -L "$ws_old" ]; }
ws_fs() { df -P "$1" 2>/dev/null | awk 'NR == 2 { print $1 }'; }

ws_move() {
  ws_lock=$ws_old.lock
  ws_tries=0
  until (set -C; : > "$ws_lock") 2>/dev/null; do
    # A lock left by a crashed hook is taken over after a minute; otherwise wait up to 3 seconds.
    if [ -n "$(find "$ws_lock" -mmin +1 2>/dev/null)" ]; then rm -f "$ws_lock"; continue; fi
    ws_tries=$((ws_tries + 1))
    [ $ws_tries -gt 30 ] && return 0
    sleep 0.1 2>/dev/null || sleep 1
  done
  if ws_is_old && [ ! -e "$ws_new" ]; then
    ws_parent=$(dirname "$ws_new")
    (umask 022 && mkdir -p "$ws_parent") 2>/dev/null
    ws_base=$(basename "$ws_old")
    if [ -n "$(ws_fs "$ws_old")" ] && [ "$(ws_fs "$ws_old")" = "$(ws_fs "$ws_parent")" ]; then
      mv "$ws_old" "$ws_new" 2>/dev/null
      # Made by something else in the meantime: mv put the folder inside it. Back where it was.
      [ -d "$ws_new/$ws_base" ] && mv "$ws_new/$ws_base" "$ws_old" 2>/dev/null
    else
      ws_tmp=$ws_parent/.workstub-moving.$$
      if cp -Rp "$ws_old" "$ws_tmp" 2>/dev/null && diff -r "$ws_old" "$ws_tmp" >/dev/null 2>&1 && mv "$ws_tmp" "$ws_new" 2>/dev/null && [ ! -d "$ws_new/.workstub-moving.$$" ]; then
        rm -rf "$ws_old"
      else
        rm -rf "$ws_tmp" "$ws_new/.workstub-moving.$$" 2>/dev/null
      fi
    fi
  fi
  # For the helper to tell the user, next time it runs (lib/home.mjs: migrate).
  ws_is_old || [ ! -d "$ws_new" ] || printf '%s\n' "$ws_old" > "$ws_new/moved-from" 2>/dev/null
  rm -f "$ws_lock"
  return 0
}
