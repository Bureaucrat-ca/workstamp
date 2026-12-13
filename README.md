# Workstamp

Timesheets and invoices from your coding sessions.

Workstamp records your Claude Code and Codex sessions on your computer: when you worked, which
files you touched, which programs ran. It turns that record into an Excel timesheet, a work
report and an invoice for each client, with no prompts or code ever stored.

[workstamp.dev](https://workstamp.dev) · [Documentation](https://workstamp.dev/docs) · [Releases](https://github.com/bureaucrat-ca/workstamp/releases)

## Install

**Claude Code**, as two separate prompts:

```
/plugin marketplace add bureaucrat-ca/workstamp
/plugin install workstamp@workstamp
```

**Codex**, then type `/hooks` in Codex and trust Workstamp's hooks:

```sh
codex plugin marketplace add bureaucrat-ca/workstamp
codex plugin add workstamp@workstamp
```

**The `workstamp` command**, for your terminal:

```sh
curl -fsSL https://workstamp.dev/install.sh | sh
```

Nothing else to install: the recorder is a shell script, and the command is a single program
downloaded from this repository's releases and checked against their SHA256 sums.

Recording starts with your next session.

## Use

```sh
workstamp setup --name "Your business"
workstamp client add northwind --rate 110
workstamp log --client northwind
workstamp hours northwind
workstamp make northwind all
```

When a session starts in a folder where Workstamp can't tell who it is for, your agent asks
(a client, a new client, or not client work). Sessions in a folder where you always chose the
same client get it automatically; change any with `workstamp assign`. `make` writes a timesheet (`.xlsx`), a work report (PDF)
and an invoice (PDF) for the current period to `~/Workstamp/<client>/`, in the client's language
(English, French or Spanish), with your taxes and terms. Hours are active time, with gaps over ten
minutes left out, rounded to the quarter hour; change any entry with `workstamp edit`, or add work
by hand with `workstamp add`. Run `workstamp help` for every command.

`workstamp app` opens the app in your browser on this computer's records: Work (see, change and
add entries), Make (documents for any range) and Settings (your business and clients).

In your agent, `/workstamp:summary` describes the current session in plain words for the client,
and `/workstamp:report` shows sessions and makes documents.

## What's recorded

Everything stays in `~/.workstamp` as plain JSON lines you can read.

| Recorded | Never recorded |
| --- | --- |
| When each event happened, with the computer's UTC offset | Prompts and replies |
| Which tool ran | Code and file contents |
| Paths of files touched | Command output |
| Program names, such as `npm test` | Full commands and arguments |
| The session's folder | Anything that looks like a key, token or password |

Each line holds the hash of the one before it. `workstamp verify` shows whether any record was
changed, removed or reordered, and whether an invoice matches the records behind it. It does
not show that the work was correct or that all work was recorded.

## Workstamp Professional

The command above is free and works offline. Professional (US$29 a month, first 30 days free,
card required) delivers the paperwork for you:

- weekly Excel timesheets, work reports and invoices, each on its own schedule per client,
  emailed to you;
- optionally sent to your client after you've had 48 hours to check them, or emailed any time;
- the app at [workstamp.dev/app](https://workstamp.dev/app), an MCP server for your agent at
  `https://workstamp.dev/mcp` (browser sign-in; the plugins include it) and the
  [/v1 API](lib/api.mjs) with keys from your account page, all on your work from every computer;
- client sign-off: a Review and approve link in each client copy, with the approval stamped;
- optionally, your agent chats kept encrypted (`workstamp setup --keep-chats on`);
- an invisible proof in each document, with an independent timestamp, that anyone can check at
  [workstamp.dev/verify](https://workstamp.dev/verify).

Each computer syncs your settings, clients and one entry per session and day; full records are
backed up encrypted with a key only you hold, and folder names never leave the computer. Download
or delete your data any time; it's deleted 90 days after your plan ends. Start at
[workstamp.dev/account](https://workstamp.dev/account) or with `workstamp plan --start`.

## Development

```sh
npm ci
npm test            # unit tests
npm run blackbox    # the real CLI, hooks and site against a local server with fakes
```

`scripts/build.sh` builds the standalone programs; pushing a `v*` tag releases them.
See [AGENTS.md](AGENTS.md) for how the code is laid out.

## License

[MIT](LICENSE). Report security issues as described in [SECURITY.md](SECURITY.md).
