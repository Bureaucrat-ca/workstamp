# The plugin's helper

Decided 2026-12-13. There is no standalone CLI. The plugin carries the recorder (hooks), a
small helper and a skill; the agent works on the account through the hosted MCP server, scripts
through the /v1 API, and Professional users through the dashboard at workstub.dev/app.

## What runs on the computer, and why

Only what can't run anywhere else:

| Helper command | Why it is local |
| --- | --- |
| `login` / `logout` | signs this computer in to the account (browser), so it can sync |
| `sync` | sends the recorded sessions (run in the background by the recorder) |
| `import` | reads the agents' transcripts, which only exist on this computer |
| `statusline [--install\|--uninstall] [--codex]` | prints a cached line; edits `~/.claude/settings.json` or `~/.codex/config.toml` |
| `statusline --mcp` | Codex's status line: a local MCP server Codex starts (it takes no remote one for this) |
| `key [--use\|--save\|--new]` | the record key never leaves the computer |
| `status` | is it recording, signed in, syncing, are the records intact |
| `assign <session> <client>` | the recorder asks at session start, before the session is on the account; the choice syncs |
| `summary <session> [text]` | the summary skill saves it with the record; it syncs with the entries |

`assign` and `summary` stay because the recorder's SessionStart prompt (hooks/record.awk, owned
by the Windows branch too) and the summary skill call them, and because the session they name
isn't on the account yet. Everything else (clients, settings, hours, manual entries, earnings,
documents, previews, delivery, export, deletion) is done on the account through MCP, API or the
dashboard.

## Runtime: a per-platform binary, fetched and checked on first use

Options considered:

1. **sh + awk + curl + openssl on Unix, PowerShell on Windows.** The recorder already works this
   way. The helper can't: sync encrypts each record with AES-256-GCM and signs each entry with
   the computer's Ed25519 key. `openssl enc` has no GCM mode; macOS ships LibreSSL, whose
   `pkeyutl` has no Ed25519; Windows PowerShell 5.1 (.NET Framework) has neither AesGcm nor
   Ed25519. Import (rebuilding sessions from JSONL transcripts) would also be written twice.
   Two hand-written crypto implementations is the riskiest choice.
2. **Node.** Not available: Claude Code's native installer and Codex don't ship Node to plugins.
3. **A per-platform standalone binary (chosen).** The helper's JavaScript (lib/sync, keys,
   import, statusline) compiled with `bun build --compile` for linux-x64/arm64, darwin-x64/arm64
   and windows-x64, attached to the GitHub release matching the plugin's version. The plugin's
   launchers (`bin/workstub` for sh, `bin/workstub.ps1` on Windows, merged from main) download the
   binary on first use, check it against the release's `SHA256SUMS` and keep it in
   `~/.workstub/bin`. This is what the CLI already did, and what the Windows branch reuses, so
   the encryption design stays as it is (no change needed to what leaves the computer).

The binary is the plugin's, not a product: no installer, no PATH entry, no docs telling users to
run it. Users talk to their agent; the skill runs the helper when it must.

The helper's entry (`bin/workstub.mjs`) imports no document code (paperwork, pdf, xlsx): documents
and watermarked previews are made only on the server, so there is no local gate to patch.

## Sign-in

`login` reuses the MCP server's OAuth (server/oauth.mjs): the helper registers as a client with
a loopback redirect (`http://127.0.0.1:<port>/callback`), opens the browser on the sign-in page
(emailed code or Google), receives the code, swaps it with PKCE for an access token, and trades
that once for a 90-day device session (`POST /api/login/oauth`). A session token isn't
single-use, so the background sync and the user's own commands can't sign each other out the way
a rotating refresh token would.

Scopes (decided 2026-12-13, server side done): the authorize request carries `scope=device`.
- `scope=device` is accepted only with a loopback redirect; the sign-in page then says "Sign this
  computer in". Its access token (10 minutes, no refresh token) works only at
  `POST /api/login/oauth`, which answers a session with `scope: "device"`.
- A device session (or plan token) may: `/api/sync/*`, `/api/status`, `/api/plan`, `/v1/*`,
  `/api/stamp` and `/api/deliver` (plan), `POST /api/logout`. It may not: API keys, export,
  account deletion, checkout, portal, connections, sign out everywhere (all need a session
  signed in on workstub.dev, `scope: "site"`).
- Only a device session or plan token may add a computer not yet registered (`device` in
  `/api/sync/config` and `/api/sync/session`); at most 25 per account.
- `POST /api/sync/key` (workstub key --new) changes the key only if the person signed in within
  10 minutes: the session's (or plan token's) `auth` time. Otherwise it answers 403 telling them
  to run `workstub login` first. Asking for the key the account already has (a rerun after a
  crash) needs nothing. After `login`, drop any cached plan token so the next one carries the new
  `auth` (login already saves `plan: null`).
- Compatibility, one release: an authorize request with no `scope` parameter and a loopback
  redirect (today's helper) gets an MCP-scope token marked `compat`, still accepted at
  `/api/login/oauth`. Remove `compat` from server/oauth.mjs and app.mjs once helpers send
  `scope=device`.
- `POST /api/logout` with the session revokes it (`workstub logout` should call it before
  forgetting the token); 401 answers with `signIn: true` mean the token was revoked.

## Status line without the network

`sync` (background, after sessions) asks the account for `/v1/earnings` and writes
`~/.workstub/statusline.json`. `statusline` only reads that file and prints one line (amounts
replaced by •••• when hidden), so a status line refresh never waits on the network.
`--install` copies nothing: it points `statusLine` at the helper, wrapping an existing command
(original run with the same stdin, Workstub's segment appended), after backing up settings;
`--uninstall` restores the original exactly.

Codex (decided 2026-12-13) has no status line command; its experimental custom status line
(`[features] tui_extensions_statusline`, `[tui] status_line_provider = { server, tool }`) reads a
`ui://` resource advertised by a tool of a local stdio MCP server, about once a second, with no
"unchanged" answer or longer interval (codex-rs 0.177: tui/src/statusline_provider/inventory.rs
skips servers with an HTTP origin, so workstub.dev/mcp can't serve it;
tui/src/chatwidget/statusline_reader.rs). So `statusline --install --codex` adds a
`[mcp_servers.workstub_statusline]` that runs `statusline --mcp` (through
`~/.workstub/codex-statusline.sh`, which finds the launcher or the newest binary after plugin
updates). Each read prints the cached line: two file reads, no network, and Codex's state (folder,
model, thread name) stays in the process. While Codex is open it refreshes the cache from
`/v1/earnings` at most every 5 minutes across all windows (the cache files' times are the claim),
so at most ~12 requests an hour per computer. The config edits are line-based and marked
`# added by Workstub`, so the rest of `config.toml` stays byte for byte and `--uninstall` puts any
replaced line back (lib/codex-statusline.mjs).

## Offline

Recording never needs the network. Without a connection, `sync` fails quietly and runs again
after the next session; the status line shows the last cached figures. The 7-day offline
entitlement is dropped: no documents are made on the computer.

The status line script is plain sh on macOS and Linux and Windows PowerShell 5.1 on Windows
(`statusline.ps1`, run as `powershell -NoProfile -ExecutionPolicy Bypass -File ...`; the user's own
status line is run with `cmd /c`). Both read only the cache files.
