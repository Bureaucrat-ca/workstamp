# Account and data

## Your account

- Free. Sign in with Google or an emailed code; no password, no card.
- Needed to sync your computers and to see hours, clients and earnings through your agent.
- Manage it at [workstub.dev/account](https://workstub.dev/account): plan, API keys, chat backups,
  download, delete.
- Workstub Professional: US$19/month, charged when you start, no trial. Cancel from the account
  page; the plan runs to the end of the period you paid for.

## What is where

| Where | What | Who can read it |
| --- | --- | --- |
| Your computer, the [Workstub folder](plugin.md#where-it-keeps-its-files) | Full session records (plain JSONL), clients, summaries, assignments, record key | You |
| Your account | Settings, business details, clients, one entry per session (or task) and day (times, hours, summary or task line, client, a hash of the folder), your edits and manual entries, invoice numbers | You and Workstub |
| Your account, encrypted | Full session records; chat backups if you turned them on (Professional) | Only the computer that recorded them (its record key) |
| Your account, Professional | List of documents made and when they were emailed to you | You and Workstub |

Never sent: folder names, and, unless you turn on chat backups (Professional, off by default; the
transcript is encrypted with your key), code, file contents, prompts or command output. Stored by AWS in Canada
(ca-central-1). Full policy: [workstub.dev/privacy](https://workstub.dev/privacy).

Limits: 1 GB of records per account; 2,000 requests a day through your agent and the API; sync counts apart (20,000).

## Record key

- Each computer makes its own at its first sync. It encrypts that computer's full records before
  they leave it; only that computer can read them back.
- The first sync shows its recovery code. Ask your agent to show it again: it saves it to
  `recovery-code.txt` in the [Workstub folder](plugin.md#where-it-keeps-its-files) (readable only by you) and says where.
- Installing Workstub again on the same computer: sign in, then give the agent the code.
- Lost: start over with a new key on that computer. What it sent encrypted is deleted and sent
  again. Other computers' records, and hours, clients and settings, stay.

## Export

| What | How |
| --- | --- |
| Everything the account holds, readable, as JSON | [workstub.dev/account](https://workstub.dev/account) → *Download your data* |
| Raw records | Copy the [Workstub folder](plugin.md#where-it-keeps-its-files) (plain JSON lines, one file per session) |
| Entries, clients, settings, documents list | The [API](api.md) with a key from the account page |

## Delete

| What | How | When |
| --- | --- | --- |
| The whole account | Account page → *Delete account*, type your email | Immediately; cancels Professional |
| Chat backups | Ask your agent, or the account page | Immediately; a deleted chat is never resent |
| One computer's sign-in | Ask your agent to sign this computer out | Immediately; it keeps recording locally |
| Local records | Delete the [Workstub folder](plugin.md#where-it-keeps-its-files) | Immediately |

After a Professional plan ends, recording, sync, your records, hours, earnings, export and
deletion keep working. 90 days later, what only Professional made on our side (the documents
list and deliveries) is deleted. Documents you downloaded are yours.

Questions about your data: [support@workstub.dev](mailto:support@workstub.dev).
