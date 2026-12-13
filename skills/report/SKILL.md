---
name: report
description: Show recorded Workstub sessions and hours, change them (hours, descriptions, billable, client), add work by hand, import past sessions from before Workstub was installed, or make a client's timesheet (.xlsx), work report (PDF) or invoice (PDF) and email it. Use when the user asks for their hours, a timesheet, a work log, to change or add work, to import their past or earlier sessions, or for a report or invoice for a client, or runs /workstub:report.
---

Run Workstub's CLI as `sh "${CLAUDE_PLUGIN_ROOT}/bin/workstub" <command>`; on Windows without `sh` (PowerShell), as `powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}\bin\workstub.ps1" <command>`. On first use it downloads its binary from the GitHub release and checks its checksum; that can take a few seconds. Add `--json` to `log`, `hours`, `setup`, `client`, `entries`, `edit`, `add`, `remove`, `make` and `documents` to read their answer as JSON. When the user is signed in to Professional these work on their account, the same as the app. Commands:

- `log [--client name|none] [--since YYYY-MM-DD]`: recorded sessions (`s_...`) with who they are for (`auto`: learned from the user's choices in that folder; `unassigned`: not chosen yet), active time and summaries. `--client none` lists the unassigned ones.
- `import [--since YYYY-MM-DD] [--agent claude-code|codex] [--dry-run]`: adds the user's sessions from before Workstub was installed, rebuilt from the transcripts Claude Code and Codex keep on this computer (Claude Code keeps about the last 30 days), with the same details live recording keeps and marked as imported. Safe to run again: sessions already recorded are skipped, and so are sessions still running, this conversation included (run it again later for those). `--dry-run` shows what would come in. Run by you, it can't ask who the work is for: tell the user to run `workstub import` in their own terminal, which asks once per folder, or to choose in `app`.
- `client`: lists clients and their schedules. `client add <name> [--rate N] [--email billing@client.com] [--cc a@x.com,b@x.com]` adds one; `client <name> [same options]` changes one; `client remove <name>` removes one (its work stays).
- `assign <session|latest> <client>`: who a session is for; a new name adds the client. `--none`: not client work. `--clear`: forget the choice.
- `setup [--name "Business name"] [--email ...] [--address ...] [--currency CAD] [--due-days 15] [--tax GST:5] [--tax-id "GST/HST:123"] [--locale fr-CA] [--keep-chats on|off [--delete-chats]]`: the user's business on invoices; alone it shows them. A name is needed before an invoice. `--keep-chats on` (Professional, off by default) also keeps each session's chat, encrypted with the user's key.
- `hours <client> [--period current|last|YYYY-MM-DD]`: billable hours per session and day.
- `entries [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--client name|none]`: every entry (a session's work on one day, or work added by hand, `m_...`), this month by default.
- `edit <session|latest|key> [--date YYYY-MM-DD] [--hours N|reset] [--description "..."|reset] [--billable|--not-billable] [--client name|--none|--clear]`: changes one entry. `--client` moves the whole session. `--date` picks the day when a session ran on more than one.
- `add --date YYYY-MM-DD --hours N --description "..." --client <name>`: work added by hand, like a call. `remove <m_key>` deletes it; recorded work can't be removed, only made not billable.
- `make <client> <timesheet|report|invoice|all> [--period current|last|YYYY-MM-DD] [--send me|client]`: writes the documents to ~/Workstub/<client>/ and prints their paths. `--period` takes any date in the period (for an invoice, the client's invoice schedule: monthly unless set). `--send` emails them (Professional): `me` to the user, `client` to the client's email, copied to its cc list and the user.
- `documents`: what was made and to whom it was emailed, and "approved on <date>" once the client approved it from the link in their copy.
- `verify [invoice.json|file.pdf|file.xlsx]`: checks that records are intact, that an invoice matches them, or a Professional document's proof (also at workstub.dev/verify).
- `app`: opens the app in the browser, to see and change work and make documents.

Examples:
- "Import my past sessions": `import --dry-run`, show the user what would come in, then `import`.
- "Mark that as not billable": `edit latest --not-billable` (or the session or key from `entries`).
- "Add a 2h call with Acme yesterday": `add --client Acme --date <yesterday's date> --hours 2 --description "Call with Acme"`.
- "Move that session to Northwind": `edit <session> --client Northwind` (add the client first with `client add Northwind` if `client` doesn't list it).
- "Make the invoice for November and email it to the client": run `client` to check the client has an email and an invoice schedule of a month, tell the user who will get it (the client's email, its cc list and them) and ask before sending, then `make <client> invoice --period <a date in November> --send client`.

Steps:
1. If the user named no client, run `client`. Run `log --client none`; if sessions are unassigned, ask the user who each is for and record it with `assign`.
2. Run `hours <client>` for the period and show the result. Ask whether any hours should change before making documents; change them with `edit`.
3. Sessions without a summary show tool and file counts. Offer to summarize sessions from this conversation with the summary skill; you cannot summarize other sessions from their records, which hold no content.
4. Run `make` and tell the user where the files are. Only add `--send` when the user asked to email them, and confirm the recipients first.

When explaining verification, say exactly this much: it shows the records have not changed since the document was made and that the document lists exactly them. It does not show that the work was correct, that the hours were justified, or that all work was recorded.
