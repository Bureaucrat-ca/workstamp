# Workstub

Timesheets and invoices from your coding sessions.

Workstub records your Claude Code and Codex sessions on your computer: when you worked, which
files you touched, which programs ran. Your coding agent then works with your Workstub account:
your hours, clients and earnings, and an Excel timesheet, a work report and an invoice for each
client. No prompts or code are ever stored.

[workstub.dev](https://workstub.dev) · [Documentation](https://workstub.dev/docs) · [Releases](https://github.com/bureaucrat-ca/workstub/releases)

## Install

**Claude Code**, as two separate prompts:

```
/plugin marketplace add bureaucrat-ca/workstub
/plugin install workstub@workstub
```

**Codex**, then type `/hooks` in Codex and trust Workstub's hooks:

```sh
codex plugin marketplace add bureaucrat-ca/workstub
codex plugin add workstub@workstub
```

Recording starts with your next session. Then ask your agent to sign this computer in to
Workstub: it opens the sign-in in your browser (Google or an emailed code; free, no card), and
the computer's sessions sync to your account from then on. Connect the MCP server too (`/mcp`,
then *workstub*, in Claude Code).

Nothing else to install. The recorder is a shell script; what else has to run on your computer
(sign-in, sync, import, the status line, your record key) is a small helper inside the plugin,
downloaded from this repository's releases on first use and checked against their SHA256 sums.
It isn't a command you install or type.

## Use

Ask your agent, for example:

- "How much have I made this month?"
- "Who are this week's unassigned sessions for?"
- "Add a 2-hour call with Northwind yesterday."
- "Import my sessions from before I installed Workstub."
- "Preview Northwind's November invoice." / "Make it and email it to them."
- "Add my hours to the status line."

When a session starts in a folder where Workstub can't tell who it is for, your agent asks
(a client, a new client, or not client work). Sessions in a folder where you always chose the
same client get it automatically. Hours are active time, with gaps over ten minutes left out,
rounded to the quarter hour; change any entry or add work by hand through your agent. Documents
are in the client's language (English, French or Spanish), with your taxes and terms.

In your agent, `/workstub:summary` describes the current session in plain words for the client,
and `/workstub:report` does the rest. Your agent uses the account through the MCP server
(`https://workstub.dev/mcp`); your scripts can use the [/v1 API](lib/api.mjs) with a key from
the account page.

## What's recorded

Everything stays in `~/.workstub` as plain JSON lines you can read.

| Recorded | Never recorded |
| --- | --- |
| When each event happened, with the computer's UTC offset | Prompts and replies |
| Which tool ran | Code and file contents |
| Paths of files touched | Command output |
| Program names, such as `npm test` | Full commands and arguments |
| The session's folder | Anything that looks like a key, token or password |

Each line holds the hash of the one before it, so a document can show the records behind it
weren't changed, removed or reordered. That doesn't show the work was correct or that all work
was recorded.

## Free and Professional

**Free:** recording, and a free account. Every computer you sign in on syncs to it; your agent
uses it through the MCP server and your scripts through the API: hours, clients, earnings, and
previews of your documents (PDFs marked PREVIEW, with no proof, not valid as the real thing).
A free account stores your records on our servers: settings, clients and one readable entry per
session and day (never the folder: a hash of it); full records encrypted with a key only you
hold. Up to 1 GB, kept while the account exists.

**Workstub Professional** (US$19 a month, charged when you start; cancel anytime, your records
stay yours) does the paperwork:

- timesheets, work reports and invoices made on your account, each with an invisible proof and an
  independent timestamp that anyone can check at [workstub.dev/verify](https://workstub.dev/verify);
- delivery on each client's schedule by email, even with your computers off, and any time you ask;
- client copies after you've had 48 hours to check them, with a Review and approve link and the
  approval stamped;
- the app at [workstub.dev/app](https://workstub.dev/app);
- optionally, your agent chats kept encrypted with your key (delete any of them yourself, any time,
  with or without a plan).

Save your record key's recovery code (ask your agent for it); other computers need it. Lost it on
every computer? Starting over deletes the old encrypted backups and each computer sends its
records again with a new key. Download or delete your data any time. If you cancel, recording,
sync, the MCP server and the API keep working; 90 days after the plan ends what only Professional
made on our side (the documents list, deliveries, approvals) is deleted. Start at
[workstub.dev/account](https://workstub.dev/account).

## Development

```sh
npm ci
npm test            # unit tests
npm run blackbox    # the real helper, hooks, MCP, API and site against a local server with fakes
```

`scripts/build.sh` builds the plugin's helper as standalone programs; pushing a `v*` tag releases
them for `bin/workstub` to download.
See [AGENTS.md](AGENTS.md) for how the code is laid out.

## License

[MIT](LICENSE). Report security issues as described in [SECURITY.md](SECURITY.md).
