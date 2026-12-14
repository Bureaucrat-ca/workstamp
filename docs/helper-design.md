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
   binary on first use, check it against the plugin's own `bin/SHA256SUMS` and keep it in
   `~/.workstub/bin`. This is what the CLI already did, and what the Windows branch reuses, so
   the encryption design stays as it is (no change needed to what leaves the computer).

The helper runs in folders other people wrote: the agent's project, where the skills and the
recorder's background sync would start it. A bun executable reads `bunfig.toml` (whose `preload`
runs code) and `.env` from the folder it starts in, so the binaries are built with
`--no-compile-autoload-dotenv --no-compile-autoload-bunfig` (and no tsconfig or package.json),
with the bun version pinned in `.bun-version`; and the launchers and the recorder start the helper
in `~/.workstub`, never the caller's folder (the caller's folder is passed as `WORKSTUB_CWD` for
paths typed on the command line). `tests/binary.test.mjs` builds the real binary and runs it in a
folder with a hostile `bunfig.toml` and `.env` (CI's Linux job, and the release before upload).

The binary is the plugin's, not a product: no installer, no PATH entry, no docs telling users to
run it. Users talk to their agent; the skill runs the helper when it must.

The helper's entry (`bin/workstub.mjs`) imports no document code (paperwork, pdf, xlsx): documents
and watermarked previews are made only on the server, so there is no local gate to patch.

## Releases and checksums

Decided 2026-12-13. The launchers trust only checksums that ship inside the plugin
(`bin/SHA256SUMS`), never the release's own `SHA256SUMS`: a release's files can be replaced by
anyone who can write to the repository's releases, and a sums file next to the binary it vouches
for proves nothing. The sums have to be in the commit the version's tag points to, but CI builds
from the tag, so it can't add them afterwards. Options:

1. **CI builds, then opens a commit or PR adding the sums.** The tag would point to a commit
   without them; the plugin version users install would need a second release, and the sums
   commit would need a write token in CI.
2. **Reproducible builds (chosen).** `bun build --compile` gives the same bytes for the same
   source and Bun version, on any machine (checked: the v0.6.0 release's five binaries are exactly
   what Bun 1.4.5 builds locally from the tag). So the maintainer builds before tagging and
   commits the sums; CI rebuilds from the tag and uploads only if its binaries match them.

The release, step by step:

1. Bump the version (`package.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`).
2. `scripts/build.sh` with the Bun in `.bun-version` (the script refuses another), then
   `cp dist/SHA256SUMS bin/SHA256SUMS`; commit both with the bump.
3. Tag `v<version>` and push. `.github/workflows/release.yml` (actions pinned by commit) builds in
   a read-only job, fails if `dist/SHA256SUMS` differs from `bin/SHA256SUMS`, runs
   `tests/binary.test.mjs` on the real binary, then a separate job with `contents: write` uploads
   them. It never replaces a file already on the release (no `--clobber`).

Changing Bun means changing `.bun-version` (and the sums, at the next release). If a build ever
stops being reproducible, the release fails before uploading anything.

## Networks that inspect TLS

Behind a corporate VPN or proxy that intercepts TLS, the computer trusts the interceptor's
certificate authority (curl and browsers work) while a program with its own list of authorities
fails. The binaries are built with `--compile-exec-argv=--use-system-ca`, so Bun uses the system's
store: the macOS keychains, the Windows certificate store, OpenSSL's on Linux (`SSL_CERT_FILE`,
`SSL_CERT_DIR` work too), plus `NODE_EXTRA_CA_CERTS`. Bun's fetch goes through `HTTPS_PROXY` /
`HTTP_PROXY` and honours `NO_PROXY`. When a request fails, the helper says why
(`lib/account.mjs: netError`): an untrusted certificate is named as such, with the likely cause,
instead of "couldn't reach". `tests/binary.test.mjs` checks, on Linux, the real binary against a
local HTTPS server signed by a test authority: refused with that message when the authority isn't
trusted, reached when it is (`SSL_CERT_FILE`), and through a CONNECT proxy. The macOS keychain and
the Windows store can't be checked in CI; they are Bun's `--use-system-ca`.

## Sign-in

`login` reuses the MCP server's OAuth (server/oauth.mjs): the helper registers as a client with
a loopback redirect (`http://127.0.0.1:<port>/callback`), opens the browser on the sign-in page
(emailed code or Google), receives the code, swaps it with PKCE for an access token, and trades
that once for a 90-day session token (`POST /api/login/oauth`), the same token an emailed-code
sign-in gives. A session token isn't single-use, so the background sync and the user's own
commands can't sign each other out the way a rotating refresh token would.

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
