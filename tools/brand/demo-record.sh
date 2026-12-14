#!/bin/sh
# Records the README demo: a real Claude Code session with this checkout as its plugin, on the
# throwaway account demo-account.mjs serves, asking "How much have I earned this month?".
#   tools/brand/demo-record.sh <scratch dir>
# Needs: claude (signed in), tmux, uv (for asciinema), node, and @xterm/xterm installed in
# <scratch>/xt (npm i @xterm/xterm@5). CLAUDE_CODE_OAUTH_TOKEN: an access token for claude in a
# fresh config folder (nothing of your own Claude Code settings, memory or plugins is loaded).
# Writes brand/readme/demo.cast and brand/readme/demo.gif.
set -eu
S=$1; R=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$S/tmp" "$S/maya"
TMPDIR=$S/tmp DEMO_HOME=$S/maya node "$R/tools/brand/demo-account.mjs" "$S/demo" > "$S/demo/server.log" 2>&1 &
server=$!
trap 'kill $server' EXIT
until grep -q ready "$S/demo/server.log" 2>/dev/null; do sleep 1; done
. "$S/demo/env.sh"
# A fresh Claude Code: onboarding done, the folder trusted, no update notices.
node -e 'const [f,cwd]=process.argv.slice(1);require("fs").writeFileSync(f,JSON.stringify({hasCompletedOnboarding:true,theme:"dark",autoUpdates:false,hasSeenAutoDefaultNotice:true,lastReleaseNotesSeen:"99",projects:{[cwd]:{hasTrustDialogAccepted:true,hasCompletedProjectOnboarding:true}}}))' "$S/demo/claude/.claude.json" "$DEMO_CWD"
cat > "$S/demo/run-claude.sh" <<RUN
#!/bin/sh
. "$S/demo/env.sh"
cd "\$DEMO_CWD"
exec env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u CLAUDE_CODE_ENTRYPOINT -u CLAUDE_CODE_SHELL_PREFIX \
  HOME="$S/maya" CLAUDE_CONFIG_DIR="$S/demo/claude" DISABLE_AUTOUPDATER=1 \
  claude --plugin-dir "$S/demo/plugin" --model sonnet --allowedTools 'mcp__plugin_workstub_workstub__*'
RUN
chmod +x "$S/demo/run-claude.sh"
tmux new-session -d -s wsdemo -x 100 -y 33 "uv tool run --from asciinema asciinema rec --overwrite -q -i 1.5 -c $S/demo/run-claude.sh $S/demo/demo.cast"
tmux set -t wsdemo focus-events on >/dev/null
sleep 9
printf '%s' "How much have I earned this month?" | fold -w1 | while IFS= read -r c; do tmux send-keys -t wsdemo -l "${c:- }"; sleep 0.06; done
sleep 1; tmux send-keys -t wsdemo Enter
sleep 40; tmux send-keys -t wsdemo C-d; sleep 0.5; tmux send-keys -t wsdemo C-d; sleep 4
tmux kill-session -t wsdemo 2>/dev/null || true
# Keep the session up to the answer (drop the exit), and plain spaces for the prompt's NBSP.
node -e 'const fs=require("fs");const [h,...l]=fs.readFileSync(process.argv[1],"utf8").trim().split("\n");const out=[h];for(const x of l){const [t,,d]=JSON.parse(x);if(d.includes("ctrl+d")||(t>20&&d.includes("\x1b[<u")))break;out.push(x.replaceAll("\\u00a0"," "))}fs.writeFileSync(process.argv[2],out.join("\n")+"\n")' "$S/demo/demo.cast" "$R/brand/readme/demo.cast"
node "$R/tools/brand/cast-frames.mjs" "$R/brand/readme/demo.cast" "$S/demo/frames" "$S/xt/node_modules/@xterm/xterm"
uv run -q --with pillow python "$R/tools/brand/gif.py" "$S/demo/frames" "$R/brand/readme/demo.gif"
