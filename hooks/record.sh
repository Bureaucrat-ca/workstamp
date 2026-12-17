#!/bin/sh
# Hook entry point for every agent: reads the hook payload on stdin and appends one event to the
# session's record, <Workstub folder>/records/YYYY-MM/<agent>-<session>.jsonl. Each line carries the
# hash of the one before it, so a changed, removed or reordered line shows.
# Needs only sh, awk and a sha256 tool (sha256sum, shasum or openssl): nothing to install.
# hooks/record.ps1 is the same recorder for Windows without sh; both write the same bytes.
# Never blocks or fails the agent: any problem and it exits 0 without output.
#   sh record.sh <agent>
agent=${1:-unknown}
# What it makes (the Workstub folder, the records, sync.log) is its owner's only.
umask 077
dir=$(dirname "$0")
# The Workstub folder (hooks/home.sh: the system's place for application data, moved there from
# ~/.workstub the first time). Without Git Bash on Windows, hooks/record.ps1 records instead.
. "$dir/home.sh" 2>/dev/null || exit 0
ws_home

now=$WORKSTUB_NOW
if [ -z "$now" ]; then
  now=$(date -u +%Y-%m-%dT%H:%M:%S.%N 2>/dev/null)
  case $now in *.[0-9][0-9][0-9]*) now=$(printf '%s' "$now" | cut -c1-23)Z ;; *) now=$(date -u +%Y-%m-%dT%H:%M:%S).000Z ;; esac
fi

# The computer's UTC offset (-0500), kept with each event so the day it falls on never moves when
# the computer's time zone changes later (travel). It stays in the record on this computer.
zone=${WORKSTUB_OFFSET-$(date +%z 2>/dev/null)}
[ -n "$zone" ] || zone=$(date +%z 2>/dev/null)

out=$(LC_ALL=C awk -v agent="$agent" -v now="$now" -v zone="$zone" -f "$dir/record.awk" 2>/dev/null) || exit 0
[ -n "$out" ] || exit 0
name=$(printf '%s\n' "$out" | sed -n 1p)
event=$(printf '%s\n' "$out" | sed -n 2p)

sha() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256
  else openssl dgst -sha256 -r
  fi | cut -c1-64
}

# A session that spans a month boundary stays in the file where it started.
file=
for f in "$home"/records/*/"$name"; do [ -f "$f" ] && file=$f; done
fresh=; [ -z "$file" ] && fresh=1
if [ -z "$file" ]; then
  month=$(printf '%s' "$now" | cut -c1-7)
  mkdir -p "$home/records/$month" 2>/dev/null || exit 0
  file=$home/records/$month/$name
fi

# One writer per session at a time: tool calls can finish together, and two lines with the same
# predecessor would fork the chain. The lock is a file the shell itself creates only if it doesn't
# exist (set -C), which is atomic; mkdir isn't with every coreutils. A lock still there after a
# few seconds is from a crashed hook.
lock=$file.lock
tries=0
until (set -C; : > "$lock") 2>/dev/null; do
  tries=$((tries + 1))
  [ $tries -gt 40 ] && { rm -f "$lock"; tries=0; continue; }
  sleep 0.1 2>/dev/null || sleep 1
done
prev=$(tail -n 1 "$file" 2>/dev/null | sed -n 's/.*"h":"\([0-9a-f]\{64\}\)".*/\1/p')
[ -n "$prev" ] || prev=0000000000000000000000000000000000000000000000000000000000000000
h=$(printf '%s%s' "$prev" "$event" | sha)
case $h in [0-9a-f]*) printf '%s,"prev":"%s","h":"%s"}\n' "${event%\}}" "$prev" "$h" >> "$file" ;; esac
rm -f "$lock"

# When a session starts: on a computer where Workstub isn't set up yet (no setup-done, which the
# setup skill leaves once it has run through, and signing out removes), the agent is asked to
# offer setting it up. Otherwise, for a new session whose client isn't known yet (neither it nor
# a rule for its folder is in places.tsv, which the helper keeps), it depends on this computer's
# answer (places.tsv's "computer" line): one client or not client work, nothing to ask; several,
# to ask who the session is for; none yet, to ask who this computer's work is for. The folder is
# looked up by the same short hash the entries carry (lib/sessions.mjs: placeOf).
#
# Codex can't update plugins by itself: when a newer release is out (latest-release.txt, which
# `workstub update-check` keeps; this hook never uses the network) than this plugin's version,
# the agent is told, once per session. Signed in, that check is started in the background at
# most once a day.
# The same on a session's first prompt when no start was recorded (the plugin was installed during
# the session): the agent is told then, in that prompt's context.
cwd=$(printf '%s\n' "$out" | sed -n 3p)
hook=SessionStart
# Any later prompt says only one thing, when work is waiting for a description (describe-due): a
# session that never ends is asked too.
later=
case $event in *'"ev":"prompt"'*) hook=UserPromptSubmit; [ -n "$fresh" ] || { cwd=; [ -f "$home/setup-done" ] && [ -s "$home/describe-due" ] && later=describe; } ;; esac
export WS_HOOK=$hook
# Every session start (a compaction too: the context starts over), and a session's first prompt
# when no start was recorded, adds one line asking the agent to name each task for the client
# (record.awk: task), whatever else is said; alone when nothing else is. So does a later prompt
# when the session's last task (else its start) is an hour old or on an earlier day: being asked
# counts as a task (task-asked/<session>), so it is at most once an hour.
asked=$home/task-asked/$name
taskdue() {
  cat "$file" "$asked" 2>/dev/null | LC_ALL=C awk -v now="$now" -v zone="$zone" '
    function sec(t,  y, m) { y = substr(t, 1, 4) + 0; m = substr(t, 6, 2) + 0; if (m <= 2) { y--; m += 12 }
      return (365 * y + int(y / 4) - int(y / 100) + int(y / 400) + int((153 * (m - 3) + 2) / 5) + substr(t, 9, 2)) * 86400 + substr(t, 12, 2) * 3600 + substr(t, 15, 2) * 60 + substr(t, 18, 2) }
    function off(z) { if (z !~ /^[+-][0-9][0-9][0-9][0-9]$/) z = zone; if (z !~ /^[+-][0-9][0-9][0-9][0-9]$/) return 0
      return (substr(z, 1, 1) == "-" ? -1 : 1) * (substr(z, 2, 2) * 3600 + substr(z, 4, 2) * 60) }
    function day(t, z) { return int((sec(t) + off(z)) / 86400) }
    function get(k,  i) { i = index($0, "\"" k "\":\""); return i ? substr($0, i + length(k) + 4, k == "z" ? 5 : 24) : "" }
    NR == 1 { first = get("t"); fz = get("z") }
    /"ev":"(start|task)"/ { t = get("t"); if (t != "" && (at == "" || sec(t) >= sec(at))) { at = t; az = get("z") } }
    END { if (at == "") { at = first; az = fz }; if (at == "") exit 1; exit !(sec(now) - sec(at) >= 3600 || day(now, zone) > day(at, az)) }'
}
WS_TASK=
case $event in
  *'"ev":"start"'*) WS_TASK=$(cd "$dir/.." && pwd)/bin/workstub ;;
  *'"ev":"prompt"'*) if [ -n "$fresh" ] || taskdue; then
      WS_TASK=$(cd "$dir/.." && pwd)/bin/workstub
      mkdir -p "$home/task-asked" 2>/dev/null && printf '{"ev":"task","t":"%s","z":"%s"}\n' "$now" "$zone" > "$asked" 2>/dev/null
    fi ;;
  *'"ev":"end"'*) rm -f "$asked" ;;
esac
export WS_TASK
said=
if [ -n "$cwd" ]; then
  said=1
  id=${name%.jsonl}
  place=$(printf '%s' "$cwd" | sha | cut -c1-16)
  latest=
  if [ "$agent" = codex ]; then
    latest=$(sed -n '1{/^[0-9]\{1,4\}\.[0-9]\{1,4\}\.[0-9]\{1,4\}$/p;}' "$home/latest-release.txt" 2>/dev/null)
    mine=$(sed -n 's/.*"version" *: *"\([0-9][0-9.]*\)".*/\1/p' "$dir/../.codex-plugin/plugin.json" 2>/dev/null | sed -n 1p)
    [ -n "$latest" ] && [ -n "$mine" ] && awk -v a="$latest" -v b="$mine" 'BEGIN { split(a, x, "."); split(b, y, "."); for (i = 1; i <= 3; i++) if (x[i] + 0 != y[i] + 0) exit !(x[i] + 0 > y[i] + 0); exit 1 }' || latest=
    if [ -f "$home/account.json" ] && [ -z "$(find "$home/latest-release.txt" -mmin -1440 2>/dev/null)" ]; then
      cli=$(cd "$dir/../bin" 2>/dev/null && pwd)/workstub
      (cd "$home" && nohup sh "$cli" update-check --quiet >/dev/null 2>&1 &) 2>/dev/null
    fi
  fi
  if [ ! -f "$home/setup-done" ]; then
    WS_ID=$id WS_LATEST=$latest WS_CLI=$(cd "$dir/.." && pwd)/bin/workstub LC_ALL=C awk -v mode=setup -f "$dir/record.awk" </dev/null 2>/dev/null
  elif ! awk -F '\t' -v a="$place" -v b="$id" '$1 == a || $1 == b || ($1 == "computer" && $2 != "-several") { f = 1; exit } END { exit !f }' "$home/places.tsv" 2>/dev/null; then
    ask=computer
    awk -F '\t' '$1 == "computer" { f = 1; exit } END { exit !f }' "$home/places.tsv" 2>/dev/null && ask=ask
    WS_ID=$id WS_LATEST=$latest WS_CLI=$(cd "$dir/.." && pwd)/bin/workstub LC_ALL=C awk -v mode=$ask -f "$dir/record.awk" </dev/null 2>/dev/null
  elif [ -n "$latest" ]; then
    WS_LATEST=$latest LC_ALL=C awk -v mode=note -f "$dir/record.awk" </dev/null 2>/dev/null
  elif [ -s "$home/describe-due" ]; then
    # Earlier sessions did work and have no description (describe-due, kept by the helper below):
    # the agent is asked to describe them, once per check, quietly (skills/describe).
    rm -f "$home/describe-due"
    WS_CLI=$(cd "$dir/.." && pwd)/bin/workstub LC_ALL=C awk -v mode=describe -f "$dir/record.awk" </dev/null 2>/dev/null
  else
    said=
  fi
fi
[ -z "$said" ] && [ -z "$later" ] && [ -n "${WS_TASK:-}" ] && LC_ALL=C awk -v mode=task -f "$dir/record.awk" </dev/null 2>/dev/null
if [ -n "$later" ]; then
  rm -f "$home/describe-due"
  WS_CLI=$(cd "$dir/.." && pwd)/bin/workstub LC_ALL=C awk -v mode=describe -f "$dir/record.awk" </dev/null 2>/dev/null
fi

# When a session starts, ends or is given a prompt (a session may never end), at most once a
# minute, the helper checks in the background whether work is waiting for a description
# (workstub describe --check keeps describe-due).
# Only once set up, with the helper already on this computer: a hook never downloads it.
case $event in *'"ev":"start"'*|*'"ev":"end"'*|*'"ev":"prompt"'*)
  if [ -f "$home/setup-done" ] && [ -z "$(find "$home/describe-checked" -mmin -1 2>/dev/null)" ] &&
    { [ -n "${WORKSTUB_DEV:-}${WORKSTUB_BIN:-}" ] || ls "$home"/bin/workstub-* >/dev/null 2>&1; }; then
    touch "$home/describe-checked" 2>/dev/null
    cli=$(cd "$dir/../bin" 2>/dev/null && pwd)/workstub
    (cd "$home" && nohup sh "$cli" describe --check >/dev/null 2>&1 &) 2>/dev/null
  fi ;;
esac

# When a session starts or ends, or at most once a minute while it runs (at a prompt, tool call or
# stop, a minute after the last one started: sync.log's time, so a long turn keeps the status line
# up to date too), in the background: what the transcripts have that the
# records don't is added (a session whose hooks never ran or stopped), then, with Workstub
# Professional, new work is sent to the account (workstub sync), so documents can be made on
# schedule. Without a plan, the first part only (workstub import --quiet), once set up. The agent
# never waits for it.
case $event in *'"ev":"start"'*|*'"ev":"end"'*|*'"ev":"stop"'*|*'"ev":"prompt"'*|*'"ev":"tool"'*)
  run=
  if grep -q '"plan"' "$home/account.json" 2>/dev/null; then run=sync
  elif [ -f "$home/setup-done" ] && [ -z "${WORKSTUB_NO_CATCHUP:-}" ]; then run=import
  fi
  if [ -n "$run" ]; then
    # In seconds (date -r: GNU, BSD and busybox alike; find -mmin rounds differently on BSD).
    case $event in *'"ev":"stop"'*|*'"ev":"prompt"'*|*'"ev":"tool"'*)
      t=$(date -r "$home/sync.log" +%s 2>/dev/null) && n=$(date +%s) && [ $((n - t)) -lt 60 ] && exit 0 ;;
    esac
    # Started in the Workstub folder, never the agent's: the project may hold files (bunfig.toml,
    # .env) that a program reads from the folder it starts in.
    cli=$(cd "$dir/../bin" 2>/dev/null && pwd)/workstub
    (cd "$home" && nohup sh "$cli" $run --quiet >> "$home/sync.log" 2>&1 &) 2>/dev/null
    touch "$home/sync.log" 2>/dev/null
  fi ;;
esac
exit 0
