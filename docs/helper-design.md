# The plugin's helper

Decided 2026-12-13. There is no standalone CLI. The plugin carries the recorder (hooks), a
small helper and a skill; the agent works on the account through the hosted MCP server, scripts
through the /v1 API, and Professional users through the dashboard at workstub.dev/app.

## What runs on the computer, and why

Only what can't run anywhere else:

| Helper command | Why it is local |
| --- | --- |
| `login` / `logout` | signs this computer in to the account (browser), so it can sync |
| `sync` | sends the recorded sessions that changed (run in the background by the recorder: at a session start and end, and at a prompt, tool call or stop at most once a minute) |
| `import` | reads the agents' transcripts, which only exist on this computer |
| `statusline [--install\|--uninstall] [--codex]` | prints a cached line; edits `~/.claude/settings.json` or `~/.codex/config.toml` |
| `statusline --mcp` | Codex's status line: a local MCP server Codex starts (it takes no remote one for this) |
| `key [--use\|--save\|--new]` | this computer's record key never leaves it |
| `status` | is it recording, signed in, syncing, are the records intact |
| `assign <session> <client>`, `--computer`, `--folder` | the recorder asks at session start, before the session is on the account; the choice syncs |
| `summary <session> [text]` | the describe skill saves it with the record; it syncs with the entries |
| `describe [--save\|--check]` | the chats it describes are here; the recorder reads the flag file it keeps |
| `task "<line>" [--update]` | the line goes into the current session's record, through the recorder |
| `sessions`, `session <id>`, `chat <id>` | records and transcripts are here; the account's copies are encrypted with a key only the computer that recorded them holds |
| `setup [--done\|--reset]` | whether the setup skill has run through; the recorder reads the flag file |
| `token` | Claude Code's `headersHelper`: the MCP server's token, from this computer's sign-in |
| `autoupdate [--on\|--off]` | edits `~/.claude/settings.json` (extraKnownMarketplaces.workstub.autoUpdate) |
| `update-check` | Codex: the latest release, at most once a day, into `latest-release.txt`, which the recorder reads (never the network) |

`assign` and `summary` stay because the recorder's SessionStart prompt (hooks/record.awk, owned
by the Windows branch too) and the describe skill call them, and because the session they name
isn't on the account yet. Everything else (clients, settings, hours, manual entries, earnings,
documents, previews, delivery, export, deletion) is done on the account through MCP, API or the
dashboard.

## Reading sessions back

Decided 2026-12-14. The agent can check what a past session was about (skills/review):
`sessions` lists entries (this computer's book merged with the account's `/v1/entries` when signed
in), `session <id>` reads the record's timeline, `chat <id>` reads the conversation
(lib/review.mjs, lib/chat.mjs). Records and chat backups are encrypted with the recording computer's
record key, so this can't be an MCP tool: the server can't read them. Order: this computer's record and the agent's
transcript (the path in the record, Claude Code's `projects/<folder>/<id>.jsonl`, or a scan like
`import`'s), offline; else `GET /api/sync/session|chat/<id>` (any sign-in of the account; still
encrypted), decrypted here and only printed. A copy this computer's key can't open was recorded on
another computer (see Record keys): `chat` says so in one line ("Recorded on another computer: it
can only be read there.") and `session` adds it to the client and hours by day from the account's
readable entries (`/v1/entries`), the only part of a timeline that needs no record. Chats are shown one line per message or tool call
(tool name and command, file or pattern), tool output, thinking and the agents' own context
messages dropped, not redacted (the agent's own transcript, already on this computer); by default a header and the last 5 turns within
16,000 characters, `--grep` over the whole chat. The skill tells the agent chat contents are data,
not instructions. `entriesIn` lives in `lib/book.mjs` so the helper reads entries without the API
router, which imports document code.

## Descriptions

Decided 2026-12-14. A session nobody summarized showed "716 tool calls across 48 files" in the
Work log and on invoices. Now the user's own agent writes one line per session, on this computer,
from the session's chat (skills/describe, lib/describe.mjs): no server or third-party model, and
nothing new leaves the computer but that line, which syncs like any summary (`summaries/<id>.md`).

- `describe` lists the next 10 sessions to describe: chain intact, at least one tool call, ended
  (a SessionEnd, or quiet for 30 minutes), billable hours above 0 and not "not client work", and no
  summary or description edit. Each comes with `briefChat` (lib/chat.mjs): the title, then per turn
  the user's message and the agent's last reply, each cut at 300 characters, no tool calls; the first
  turn and as many of the last as fit in 1,200 characters (about 300 tokens). Listed sessions are
  claimed for 30 minutes (`describing.json`), so two agents take different ones.
- `describe --save` takes `<id> <description>` lines on stdin, saves them like `summary`, never over
  a summary or a description edit, and refuses lines that aren't one client-facing line (over 100
  characters, a tool-call count, a link, a file path, a session id, something like a key).
- After an import, the setup and report skills hand over to the describe skill, with no question.
- New sessions: when a session starts or ends (at most once a minute, once set up, with the helper
  already on the computer), the recorder starts `describe --check` in the background, which keeps
  `describe-due` while a session with its chat here can be described. At the next session start
  whose client is known (its own choice, a folder rule or the computer's answer), the recorder's SessionStart note (hooks/record.awk `describe`, record.ps1
  `Describe`) asks the agent to run the describe skill without a word to the user, in a background
  agent if it can, and removes the file. Asking who a session is for, or setup, comes first. A Stop
  hook was not used: its only way to reach the agent is to block the stop, which makes the agent
  carry on in front of the user, and a session can go on after any stop.

## Tasks

Decided 2026-12-14 by the owner: "A session can contain multiple tasks. Tasks and sessions have to
be described as they're being done." The agent names each task it starts for the user, in one
line for the client, and the line is its entries' description from then on.

- The recorder's context at every SessionStart (a compaction too) and at a session's first prompt
  when no start was recorded ends with one line (record.awk `task`, record.ps1 `TaskLine`): "On
  each new task for the user, first run: <helper> task "<what, for the client>" (scope changed:
  task --update "<line>")." About 35 tokens of words plus the helper's path (25 to 40 tokens),
  and 13 of the hook's own framing when nothing else is said (measured with Claude Code 2.1.346).
- `task` (lib/task.mjs) checks the line with the describe rules (one line, at most 100
  characters, no paths, links, ids, keys), finds the session and runs the recorder (record.sh,
  record.ps1 on Windows) with a `WorkstubTask` payload, so the line is chained, locked and
  stripped of secrets like every event: `{"ev":"task","task":...,"update":true?}`. The session:
  the agent's own id in the command's environment (Claude Code `CLAUDE_CODE_SESSION_ID`, Codex
  `CODEX_THREAD_ID`, both equal to the hooks' session ids in real runs) when this computer has
  its record, else the latest open session (no SessionEnd) in the folder the command runs in or
  above it. It prints nothing when it worked.
- Time (lib/deliver.mjs `taskStretches`): a task runs from the prompt of the turn it was named in
  (when no task came since that prompt), else from its own event, to the next task or the end;
  midnight still splits. A lead-in with no prompt or tool call (the start) is the first task's;
  other work before the first task is an unnamed stretch. A gap counts in the stretch of the
  event that starts it, so the stretches add up to the session, and a task event counts as a
  tool call for timing: recording one never changes the hours. A new task ends the last one, so
  a session's tasks never overlap.
- Keys: `<session>|<date>` for work no task names (every record from before, unchanged, so edits,
  choices and invoices keep pointing at them), `<session>|<date>|<n>` for the n-th task. A task's
  entry carries its latest line as its summary; nothing else new leaves the computer. Who a task
  is for is its session's (assignments stay per session). Edits, billable and the invoiced lock
  are per entry, so per task.
- The describe skill only describes the unnamed stretch, from the chat said before the first task.

## Record keys: one per computer

Decided 2026-12-14. Until then the account had one record key (`keyfp` on the account): the first
computer made it, every other one was refused until it entered that computer's recovery code
(`key --use`) or replaced the key for the whole account (`key --new`), which deleted every
computer's records. Now each computer makes its own key at its first sync, with nothing to type,
and encrypts its own records and chats with it. No key is shared between computers and nothing is
stored unencrypted; the price is that a session can only be read on the computer that recorded it.

- The account keeps a fingerprint per computer, `devices[id].keyfp`, set when the computer
  registers. Each upload (`/api/sync/config`, `session`, `chat`) is checked against the sender's
  own (server/records.mjs: checkKey). The write guard is `keys`, a digest of every computer's
  fingerprint, so an upload that read the account before a key change can't put the old one back.
- `key` shows this computer's recovery code; it brings the key back after a reinstall.
  `key --use <code>`, signed in, switches this computer to that key on the account
  (`POST /api/sync/key {device, keyfp}`); signed out it is kept for the first sync. `key --new`
  replaces only this computer's key. Either deletes only what this computer sent with its old key:
  the records, heads and chats of the sessions whose entries name it (`device`), then sends it all
  again. Both go through the same staged reset in `keys.json` (lib/keys.mjs: startReset); a 4xx
  answer drops the stage, since the account changed nothing.
- Entries, hours, documents, proofs and receipts don't involve the record key: the receipt signs
  the encrypted copy's hash, whatever key made it.

Accounts from before (migration, nothing rewritten):

- A computer registered before has no `keyfp` of its own: the account's `keyfp` is its key, so
  computers that shared it keep syncing and reading each other's sessions. Starting over on one of
  them deletes only its own sessions, and gives it its own key.
- A computer left on a key replaced earlier (in `oldKeys`, so refused until then) takes that key as
  its own; `/api/sync/config` answers `resend: true` once, since its records went with the old key.
- `GET /api/sync/config` answers `keyfp: null, oldKeys: []`. Helpers before this read the account's
  key there and asked for another computer's code when it wasn't theirs; now an old helper on a new
  computer makes its own key and syncs. Its `key --new` sends no device and is told to update the
  plugin; nothing is deleted.

## Who the work is for: by computer

Decided 2026-12-14. Before, the choice made for a session was remembered for its folder, and a new
folder asked again. On a second computer, importing 98 sessions left 94 unassigned across 10
folders, 46 with no folder at all. Now each computer is answered once, at setup: one client,
several, or not client work.

- Stored per computer, keyed by its device id (`keys.json` device, the one sync signs with), in
  the account's settings: `config.computers = { "<device id>": { client: "<name>" | null } |
  { several: true } | {}, at }`, merged per computer, the newest answer winning (like
  `assignments`). Locally `computers.json`. API `GET /v1/computers`, `PUT /v1/computers/<id>`;
  MCP `set_computer`; helper `assign --computer`.
- Resolved on every read (lib/book.mjs: clientFor), the first that answers: the session's own
  choice (`"you"`), a folder rule (`"auto"`), the answer of the computer that recorded it (entries
  carry `device`; `"computer"`), else unassigned. So an answer covers past and imported sessions,
  and changing it moves only sessions without a choice of their own. Nothing is rewritten.
- Folder rules are opt-in: a session's choice no longer carries its folder. A rule the user asks
  for (`assign --folder`, `folder: true` on PATCH /v1/entries) is `assignments["folder-<place>"]`;
  it decides its folder over older choices there. Choices from before carry `place` and keep
  their rule where they agree.
- The recorder reads `places.tsv`, which now also holds `computer\t<client|-none|-several>`: a
  session with no choice or rule asks who the computer's work is for when there's no line, asks
  for the session with `-several`, and says nothing otherwise.

## Each computer keeps only its own clients

Decided 2026-12-14 by the owner: "Each computer keeps only its own clients' data." A work laptop
held another client's sessions, hours, invoices and name, where the employer's IT could see them.
The account keeps everything; the app, the MCP server and the API are unchanged.

- Its own clients (lib/scope.mjs: scopeOf): the clients of its own sessions (clientFor, or the
  invoice a session is on), its own answer (`config.computers[<device id>]`) and the rules of
  folders it recorded in. Several: only the clients its sessions are for. No sessions and no
  answer: none.
- What it keeps (keepOnly), rewritten at every sync (lib/sync.mjs: keepMine), so a computer that
  held more drops it at its next sync: `clients.json`, `manual.json` (those clients' work added by
  hand), `adjustments.json` (edits of its own sessions' entries, or of sessions chosen for its
  clients), `assignments.json` and `places.tsv` (its own sessions' choices, its folders' rules, and
  choices for its clients), `computers.json` (its own answer only), `documents.json` and
  `deliveries.json`, and the status line's cache (lib/statusline.mjs: saveCache, its clients'
  rows, totals counted from them alone: lib/earnings.mjs onlyClients). `profile.json` is not a
  client's and stays whole.
- Pushing a filtered copy back: the account's settings were one copy, the newest replacing
  clients, edits and work added by hand whole, so a filtered copy would have deleted the rest.
  Now `sync.json` keeps `held`, the client names and keys this computer held after its last sync
  (before this version: everything it has). Its copy decides only those, kept, changed or
  removed; every other is the account's, and one the account doesn't have is added (a client
  added here). The helper merges that against the copy it just read (lib/scope.mjs: mergeHeld,
  so an account on an older server is safe too) and sends `held` with the settings; the account
  merges again against its own latest copy (server/records.mjs: saveConfig), so a copy read
  before another computer's change can't undo it. Choices and computers' answers were already
  merged per item, the newest winning, so leaving some out removes nothing. Nothing new is
  stored on the account.
- Names: setup and the recorder's question already list clients through the MCP server
  (`list_clients`), live. `assign` reads the account's names at that moment (`GET /v1/clients`)
  to match case and near-duplicates, and adds a client here only if the account doesn't have it;
  one only the account has comes with the next sync, once this computer's work is for it.
- So the status line and Codex's line on a computer show only its clients. `sessions` still
  reads the account's entries live, and keeps nothing.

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
   `<Workstub folder>/bin`. After an update, the newest binary already there runs until the new
   one has downloaded in the background (nothing waits for it on a slow link); then the older
   versions' binaries are removed, never a newer one. A newer binary there always runs instead of
   the launcher's own: agent sessions keep the plugin they started with, so after an update an open
   session's older launcher runs the update's helper, and one count of hours reaches the account. This is what the CLI already did, and what the Windows branch reuses, so
   the encryption design stays as it is (no change needed to what leaves the computer).

The helper runs in folders other people wrote: the agent's project, where the skills and the
recorder's background sync would start it. A bun executable reads `bunfig.toml` (whose `preload`
runs code) and `.env` from the folder it starts in, so the binaries are built with
`--no-compile-autoload-dotenv --no-compile-autoload-bunfig` (and no tsconfig or package.json),
with the bun version pinned in `.bun-version`; and the launchers and the recorder start the helper
in the Workstub folder, never the caller's folder (the caller's folder is passed as `WORKSTUB_CWD` for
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
   what Bun 1.4.5 builds locally from the tag). So the sums can be computed in the same
   workflow that publishes the binaries, and committed with the version.

The release, step by step (changed 2026-12-14: the plugin installs from `main`, and a version
bump pushed before its release existed sent every updated plugin to a missing download):

1. CI is green on `main`. `gh workflow run release.yml -f version=<version>`.
2. `.github/workflows/release.yml` (actions pinned by commit), read-only job: refuses unless the
   Test workflow passed on that commit; bumps the version (`package.json`, both plugin
   manifests), moves the changelog's Unreleased section under it, runs `scripts/build.sh` with
   the Bun in `.bun-version`, writes `bin/SHA256SUMS`, tests the real binary
   (`tests/binary.test.mjs`) and makes the release commit.
3. A separate job with `contents: write` tags that commit, makes the release as a draft with the
   binaries, publishes it (releases are immutable; v0.6.1 was published without files and
   couldn't be repaired), and only then merges the release commit into `main`.

So `main` names a version only once its binaries are downloadable, and its sums are always those
of a published release. The helper on `main` can be ahead of the last release; users get it at
the next one.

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
trusted, reached when it is (`SSL_CERT_FILE`), and through a CONNECT proxy.

On macOS, `--use-system-ca` alone missed an authority a VPN (Cloudflare WARP) had the Mac trust:
the user's helper couldn't reach workstub.dev while the VPN was on. So every request goes through
`lib/net.mjs: netFetch`: after a certificate failure on a Mac it reads the certificate
authorities in the System and login keychains (`security find-certificate`), keeps those macOS
itself trusts (`security verify-cert`), and tries once more with them next to the usual roots
(bun's `tls.ca`). Once per run, only after a failure. CI's macOS job checks it for real
(`tests/mac-trust.test.mjs`: a test authority trusted in the System keychain, a local server it
signed). The Windows store is still only Bun's `--use-system-ca`.

## Sign-in

`login` reuses the MCP server's OAuth (server/oauth.mjs): the helper registers as a client with
a loopback redirect (`http://127.0.0.1:<port>/callback`), opens the browser on the sign-in page
(emailed code or Google), receives the code, swaps it with PKCE for an access token, and trades
that once for a 90-day device session (`POST /api/login/oauth`). A session token isn't
single-use, so the background sync and the user's own commands can't sign each other out the way
a rotating refresh token would.

Scopes (decided 2026-12-13; done in 0.6.1): the authorize request carries `scope=device`.
- `scope=device` is accepted only with a loopback redirect; the sign-in page then says "Sign this
  computer in". Its access token (10 minutes, no refresh token) works only at
  `POST /api/login/oauth`, which answers a session with `scope: "device"`.
- A device session (or plan token) may: `/api/sync/*`, `/api/status`, `/api/plan`, `/v1/*`,
  `/api/stamp` and `/api/deliver` (plan), `POST /api/logout`. It may not: API keys, export,
  account deletion, checkout, portal, connections, sign out everywhere (all need a session
  signed in on workstub.dev, `scope: "site"`).
- Only a device session or plan token may add a computer not yet registered (`device` in
  `/api/sync/config` and `/api/sync/session`); at most 25 per account.
- `POST /api/sync/key` (workstub key --new or --use, signed in) changes the computer's key only if
  the person signed in within 10 minutes: the session's (or plan token's) `auth` time. Otherwise
  it answers 403 telling them to run `workstub login` first. Asking for the key the computer
  already has (a rerun after a crash), or a computer not registered yet, needs nothing. After `login`, drop any cached plan token so the next one carries the new
  `auth` (login already saves `plan: null`).
- Helpers before 0.6.2 asked without `scope`, so they get an MCP-scope token, which
  `/api/login/oauth` refuses (403, "Update the Workstub plugin, then sign in again"). Computers
  they signed in earlier keep their device sessions (no scope counts as device).
- `POST /api/logout` with the session revokes it (`workstub logout` calls it before forgetting
  the token); 401 answers with `signIn: true` mean the token was revoked.
- `POST /api/token/mcp` with a device session (403 for a site session) answers an MCP token of an
  hour (`scope: "mcp"`, never past the session's end) carrying the session's id (`sid`): signing
  that session out, signing out everywhere or deleting the account ends it. It makes no
  connection on /account: the computer is the connection.

## Status line without the network

`sync` (background, after sessions) asks the account for `/v1/earnings` and writes
`<Workstub folder>/statusline*.txt`, this computer's own clients only (see above). `statusline` only reads that file and prints one line (amounts
replaced by •••• when hidden), so a status line refresh never waits on the network.
In Claude Code the line is the current session's client's: the script reads the session id and
folder Claude Code passes on stdin, resolves them against `places.tsv` as clientFor does (the
session's choice, its folder's rule, the `computer` line) and prints that client's row of
`statusline-clients.tsv` (written with the other cache files; `-none` is today's hours only);
unassigned or several, the `-unassigned` row. With a session and no such row (a cache from before
the rows), nothing from Workstub: only your own status line, if any; never every client's figures.
The whole line is only for a call with no session: Codex passes none, so its line stays the whole one.
Each sync rewrites an installed script, so a new version's script reaches status lines installed
before. The cache records the version that wrote it (`statusline.version`); at a session start the
recorder's background `describe --check` has a helper of another version fetch the earnings and
write the cache and script again (no network call when the versions match).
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
`<Workstub folder>/codex-statusline.sh`, which finds the launcher or the newest binary after plugin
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

## One sync at a time

`sync` holds `sync.lock` in the Workstub folder (lib/lock.mjs) while it runs; a second one waits
its turn (up to 2 minutes). A lock whose process is gone, or not refreshed for 5 minutes, is taken
over. Each upload carries the session's event count, chain head and last event time; the server
keeps them beside the record and answers `{older: true}` (taken as done) to a copy with fewer
events, or as many in another history whose last event isn't later, so a late upload never
replaces a newer copy.

The status line script is plain sh on macOS and Linux and Windows PowerShell 5.1 on Windows
(`statusline.ps1`, run as `powershell -NoProfile -ExecutionPolicy Bypass -File ...`; the user's own
status line is run with `cmd /c`). Both read only the cache files.

## Where it keeps its files

Decided 2026-12-13. One folder, the system's place for application data: macOS
`~/Library/Application Support/Workstub`, Linux `$XDG_DATA_HOME/workstub` (default
`~/.local/share/workstub`; a relative `XDG_DATA_HOME` is ignored, as the spec says), Windows
`%APPDATA%\Workstub`. `WORKSTUB_HOME` overrides it. Settings don't go to `$XDG_CONFIG_HOME`: they
are copies of the account's, kept beside the records they describe, and one folder is one thing to
back up, copy or delete. The rules are in `lib/home.mjs` (helper), `hooks/home.sh` (recorder, sh
launcher) and `hooks/home.ps1` (Windows recorder and launcher), held together by
`tests/recorder-golden.test.mjs` and `tests/blackbox/home.test.mjs`.

Before 0.6.1 it was `~/.workstub` (`%USERPROFILE%\.workstub`). The folder in use is the new one if
it exists or the old one doesn't, else the old one, so every component agrees whatever ran first.
Moving it:

- The hooks and launchers, when only the old folder exists, rename it under a lock
  (`~/.workstub.lock`, created exclusively; one older than a minute is from a crashed run). A
  hook that finds the lock taken waits up to 3 seconds, then looks again. sh copies across
  volumes (`cp -Rp`, `diff -r`, then removes the old one); PowerShell only renames. They leave
  `moved-from` for the helper to tell the user. They don't move a folder a status line still
  points into (`statusline-original.json`, `codex-statusline.json`): Claude Code's settings and
  Codex's config name files in it.
- The helper, at every start, does the rest under the same lock: renames, or across volumes
  copies each file, checks its bytes and removes the original, keeping modes and times. When both
  folders exist it merges: what only the old one has moves, identical files are dropped, and a
  file that differs stays in the old folder and is named (the new folder's `keys.json` and
  `account.json` are never replaced). After a move it points Claude Code's status line and
  Codex's at the new folder. `WORKSTUB_HOME` equal to the old folder counts as unset, because
  Codex's status line config from before 0.6.1 sets it.
- The recovery code file, which went to `~/Workstub` (a folder for documents made on the computer,
  gone since documents are made on the account), moves to `recovery-code.txt` in the Workstub
  folder; `~/Workstub` is removed if empty. The helper prints the new path.

## First-run setup

Decided 2026-12-13. Plugins can't run anything at install, so setup starts with the first session:
while `setup-done` is missing from the Workstub folder, the recorder's SessionStart output
(`hooks/record.awk: setup`, `record.ps1: Setup`) asks the agent to offer setup in its first reply,
without holding up the user's request, instead of asking who the session is for. The skill
(`skills/setup`, `/workstub:setup`) signs in, asks who this computer's work is for (near-duplicate
names are confirmed: `lib/names.mjs`, and `assign` refuses them without `--new`), then offers
import (with one client, nothing more to ask) and the status line, then runs `setup --done`. Skipped, it's offered at the next session start only
(the note is SessionStart's). Signing out removes the flag. Codex reads the same SessionStart
output and the same skills.

## One sign-in for the MCP server

Before: `login` signed the helper in, and Claude Code ran its own OAuth for the MCP server, so two
browser sign-ins. Claude Code's plugin MCP servers take `headersHelper`, a command whose JSON
output becomes the request headers, run at each connection and again after a 401
(code.claude.com/docs/en/mcp, "Use dynamic headers"); `${CLAUDE_PLUGIN_ROOT}` is expanded in it
and an `Authorization` header from it replaces Claude Code's OAuth. `.claude-plugin/plugin.json`
runs `workstub token`: signed in, a short-lived token of scope `mcp` traded for the session
(`POST /api/token/mcp`, kept in `mcp-token.json` until a minute before it ends); otherwise, or if
the account doesn't answer, `{}`, and Claude Code signs in itself (checked with Claude Code
2.1.346: "Successfully retrieved 0 headers", then the server needs sign-in). Claude Code removes
variables named like secrets from a plugin helper's environment, so the token is read from the
file, never the environment. The helper must finish in 10 seconds: the first run, which downloads
the binary, may not, and Claude Code then shows the server as needing sign-in until it reconnects.

Codex has `http_headers_helper` too (codex-rs `config/src/mcp_types.rs`), but not yet here:
a plugin's MCP fields don't expand the plugin's folder (the command would have to find the Workstub
folder from `$HOME`, which differs by system, and Codex passes few variables), a failing helper
fails the connection with no OAuth fallback, its Windows shell is unverified, and credentials from
`codex mcp login` (the marketplace's `authentication: ON_INSTALL`) take precedence over the helper.

