# The Workstub plugin

The plugin for Claude Code and Codex: a recorder (hooks), a small helper, five skills and the
hosted connection to your Workstub account (the MCP server comes with the plugin; there is
nothing else to add). You use it by talking to your agent.

- [Install, update and uninstall](install.md)
- [Troubleshooting](troubleshooting.md)
- [Account and data](account.md)
- Building on the account: [MCP server](mcp.md), [HTTP API](api.md)

## Get started

1. [Install the plugin](install.md). Recording starts with your next session.
2. In that first session, your agent offers to set Workstub up (or run `/workstub:setup` any
   time). It goes step by step, and each step can be skipped:
   1. Sign in: your browser opens once; sign in with Google or an emailed code. Once per
      computer. This also connects your agent to your account.
   2. Who this computer's work is for: one of your clients, a new client, several clients, or not
      client work. A name close to an existing client's ("acme inc" for Acme) is checked with you
      first.
   3. Optionally, import your sessions from before Workstub. With one client, they're that client's.
   4. Optionally, add today's hours to the status line (in Codex, it replaces the built-in footer
      items while it's on).
   Until setup is finished, it's offered again at the start of each session, never mid-session.
3. Save this computer's recovery code when the agent shows where it is.
4. Add a client's details: "Northwind is 120 CAD an hour, billing@northwind.example."

## What to ask

| Ask | Result |
| --- | --- |
| "How much have I earned this month?" | Today's and this cycle's hours and amounts per client and currency |
| "Show my work for last week." | Entries with recorded and billed hours |
| "Who are this week's unassigned sessions for?" | The agent asks you, then assigns them |
| "That session was for Northwind." | Assigns that session |
| "This computer's work is for Northwind now." | Its sessions without their own choice move |
| "This folder is for Acme." | A rule for that folder, over the computer's answer |
| "Mark Tuesday's session as not billable." | Off the bill; recorded time kept |
| "Bill 1.5 hours for this morning's session." | Billed hours changed |
| "Add a 2-hour call with Northwind yesterday." | Manual entry |
| "Import my sessions from before I installed Workstub." | Past sessions added, marked imported |
| "Add my hours to the status line." | Today's hours and unbilled amount in the status line |
| "Preview Northwind's November invoice." | Lines, totals, PDFs marked PREVIEW |
| "Make Northwind's November documents and email them to me." | Timesheet and invoice (Professional) |
| "Show my recovery code." | The record key's recovery code |
| "What did I do in Tuesday's Acme session?" | The agent finds it and reads back its timeline or chat |

Slash commands: `/workstub:setup` sets Workstub up on this computer. `/workstub:describe` writes the
client-facing line for the current session, or for sessions without one. `/workstub:review`
looks back at a past session to check what was done. `/workstub:describe` gives sessions without a
description one line each. `/workstub:report` covers everything else.

## Clients and sessions

- A client is a name you add, with a rate, currency and optional email, contact, taxes, payment
  terms, notes and language (`en`, `fr`, `es`).
- Each computer's work is for one client, several, or not client work, answered once at setup.
  With one client (or none), every session on it, imported ones too, follows, with no question.
  With several, each new session asks.
- Who a session is for, first to answer: the session's own choice, a folder rule you asked for
  (shown as `auto`), the computer's answer. Folders otherwise play no part.
- Change any session's client, or the computer's answer, later by asking. Changing the answer
  moves only the sessions without their own choice.

## Descriptions

Each session that did billable work says what it did, in one line for the client ("Fixed the
deploy script's TLS check"): on the timesheet and in the Work log (the invoice sums the period).

- Tasks: as your agent starts each task you give it, it names it (`task "<line>"`; `--update`
  when the task changes). A session can hold several; each is its own entry, with its own line,
  hours and timesheet line, and the status line shows the current one.
- Work before a session's first task is described as below.
- The describe skill writes it for the session you're in, when you ask.
- After an import, your agent describes the imported sessions, from their chats on this computer.
- Each day of work without one is described by your agent half an hour later, or by your next
  session's agent, quietly, whether or not the session has ended.
- Your agent writes them on your computer; only the line is synced, like any summary. A
  description you or your agent already wrote is never replaced. Sessions whose chat is no longer
  on the computer keep the count of tool calls and files.

## Hours

- Active time: the time between recorded events. Your own pauses over ten minutes are left out; time the agent spends working counts, up to two hours at a stretch.
- Each entry (a session, or one of its tasks, on a day) is billed its exact time; each client's day
  rounds to the quarter hour, on its largest line, so the lines add up. Hours you set and invoiced
  work never change.
- Sessions past midnight are split at midnight. Days follow your computer's time zone; work keeps
  the day it had where it was recorded.
- Overlapping sessions are flagged, and the same minutes are billed once per client: time shared with an earlier entry of that client is that entry's.
- Recorded time is kept; your changes are stored beside it.

## What's recorded

Plain JSON lines in the Workstub folder, one file per session.

| Recorded | Never recorded |
| --- | --- |
| When each event happened, with the computer's UTC offset | Prompts and replies |
| Which tool ran | Code and file contents |
| Paths of files touched | Command output |
| Program names, such as `npm test` | Full commands and arguments |
| The session's folder | Anything that looks like a key, token or password |
| Where the agent keeps its transcript (the path only) | |

Each line holds the SHA-256 hash of the line before it, so changed, removed or reordered lines
show.

## Import

Sessions from before you installed Workstub, rebuilt from the transcripts Claude Code (about 30
days) and Codex keep on your computer. Only what the recorder would keep is kept. Imported work is
marked. Safe to run again: recorded and running sessions are skipped.

## Status line

Today's hours and this billing cycle's unbilled amount, for the current session's client:

```
Radium · Today 0.5 h · US$75.00 │ Dec 8.8 h · US$1,540.00 unbilled
```

Not client work: today's hours only. Not assigned yet: every client's.

- **Claude Code**: added to `statusLine` in `settings.json`. An existing status line runs first
  and Workstub's segment follows. Settings are backed up; removing it restores yours exactly.
- **Codex**: shown in Codex's footer through its experimental custom status line
  (`~/.codex/config.toml`; your other settings are kept). Every client's figures.
- Reads a local cache written by sync. Claude Code's never uses the network; while Codex is open,
  Codex's refreshes the cache from your account at most every 5 minutes.
- Hide amounts: turn on *Hide amounts* in settings, or set `WORKSTUB_HIDE_AMOUNTS=1`.

Ask your agent to add or remove it.

## Documents (Professional)

| Document | Format |
| --- | --- |
| Timesheet | Excel (`.xlsx`), one row per session (or task) and day: times, source (recorded or added by hand), files changed, recorded and billed hours, amounts, totals |
| Invoice | PDF, numbered in order, your business details, service period, up to five taxes, payment terms and instructions |

- Per client: rate, currency, taxes, terms, contact, notes, language (English, French,
  Spanish).
- Made on your account, by your agent, the app or the billing cycle.
- Delivery: at the end of each client's billing cycle (every week, two weeks or month, or up to 14
  days before), one email to you with all three documents, the total and a few numbers, even with
  your computers off. Workstub never emails your clients: check the documents, then forward them.
- Each document carries Workstub's signature and an RFC 3161 timestamp (DigiCert or Sectigo).
  Anyone can check it at [workstub.dev/verify](https://workstub.dev/verify), in the browser.
- Without Professional, your agent previews them: real figures, PDFs marked PREVIEW, no proof.

Verification shows a document is unchanged since it was signed, when it was timestamped, and that
it lists exactly its records. It does not show the work was correct, the hours were justified, or
that all work was recorded.

## The helper

What must run on your computer is done by a small helper inside the plugin. Your agent and the
recorder run it; it isn't on your PATH. On first use it is downloaded from this repository's
releases for your system and checked against the checksums that ship with the plugin
(`bin/SHA256SUMS`).

| Command | Does |
| --- | --- |
| `status [--json]` | Recording, sign-in, sync, record integrity, unassigned sessions |
| `login`, `logout` | Sign this computer in (browser) or out. Signed out, it records and sends nothing |
| `sync` | Send new sessions now. Runs by itself after sessions |
| `import [--since YYYY-MM-DD] [--agent claude-code\|codex] [--dry-run]` | Import past sessions |
| `assign <session\|latest> <client>` (`--none`, `--clear`) | Who a session is for |
| `assign --computer [<client>\|several\|none]` | Who this computer's work is for (no answer: shows it) |
| `assign --folder <client>` (`--none`, `--clear`, `--cwd DIR`) | A rule for a folder |
| `summary <session\|latest> [text \| --stdin]` | Save or show a session's summary (`--stdin`: the text on stdin) |
| `task "<line>" [--update]` | Name the task this session starts now, for the client (`--update`: a better line for the current one) |
| `describe [--imported] [--limit N] [--json]` | The next days of work without a description, each with that day's chat in short |
| `describe --save` | Save descriptions from stdin, one line per day (`<id>@<date> <description>`); never over one already written |
| `statusline [--install\|--uninstall] [--codex]` | The status line |
| `key [--use <code>] [--save [file]] [--new]` | Show, restore, save or replace this computer's record key |
| `sessions [--from --to --client --agent --grep TEXT [--chats] --json]` | Past sessions (30 days by default) with their short ids |
| `session <id> [--json]` | A session's timeline: stretches, tools, programs, files, hours, client. No message contents |
| `chat <id> [--tail N] [--grep TEXT] [--json]` | What was said and done: the last 5 turns by default |

To run one yourself: `sh <plugin folder>/bin/workstub status` (macOS, Linux), or
`powershell -NoProfile -ExecutionPolicy Bypass -File <plugin folder>\bin\workstub.ps1 status`
(Windows).

## Looking back at a session

Your agent can check what a past session was about (the review skill): `sessions` finds it,
`session <id>` shows its timeline from the record, `chat <id>` reads back the conversation, one
line per message or tool call, without tool output, as it was written.
The chat comes from the agent's transcript on this computer; if it's gone (Claude Code keeps about
30 days), from your account's chat backup (Professional, chat backup on), decrypted on this
computer with its record key. A session recorded on another computer can only be read there; here
it shows its client and hours. Nothing decrypted is sent anywhere. Local sessions work offline.

## Sync and your record key

- Each signed-in computer syncs settings, clients and one entry per session (or task) and day
  (times, hours, summary or task line, client, a hash of the folder). Folder names never leave the computer.
- Full records are sent encrypted with the computer's own record key, made at its first sync.
  Only that computer holds it.
- Its recovery code restores the key if Workstub is installed again on that computer.
- Offline, recording continues; sync catches up later.

See [Account and data](account.md) for what the account keeps, export and deletion.

## Where it keeps its files

One folder, the system's usual place for an application's data. It holds the records, settings
copied from your account, the sign-in, your record key and its recovery code file, the status
line's cache and the helper's binary.

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Workstub` |
| Linux | `$XDG_DATA_HOME/workstub`, by default `~/.local/share/workstub` |
| Windows | `%APPDATA%\Workstub` |

`WORKSTUB_HOME` puts it elsewhere. Versions before 0.6.1 used `~/.workstub` (`%USERPROFILE%\.workstub`
on Windows): the first session or helper run after updating moves it, whole, and the helper says
so. If both folders exist, the helper merges them: files only in the old folder move over, and any
file that differs between the two stays in the old folder, untouched, and is named (the new folder's
record key and sign-in are always the ones kept). The recovery code file moves from
`~/Workstub/workstub-recovery-code.txt` to `recovery-code.txt` in the Workstub folder.

