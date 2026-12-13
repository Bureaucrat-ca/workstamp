---
name: report
description: Show recorded Workstamp sessions and hours, or make a client's timesheet (.xlsx), work report (PDF) or invoice (PDF) from them. Use when the user asks for their hours, a timesheet, a work log, or a report or invoice for a client, or runs /workstamp:report.
---

Run Workstamp's CLI as `sh "${CLAUDE_PLUGIN_ROOT}/bin/workstamp" <command>`. On first use it downloads its binary from the GitHub release and checks its checksum; that can take a few seconds. Commands:

- `log [--client name|none] [--since YYYY-MM-DD]`: recorded sessions with who they are for (`auto`: learned from the user's choices in that folder; `unassigned`: not chosen yet), active time and summaries. `--client none` lists the unassigned ones.
- `client`: lists clients and their schedules.
- `client add <name> [--rate N] [--email billing@client.com]`: adds a client.
- `assign <session|latest> <client>`: who a session is for; a new name adds the client. `--none`: not client work. `--clear`: forget the choice.
- `setup --from "Business name" [--currency CAD] [--due-days 15]`: the name and terms on invoices. Needed before an invoice.
- `hours <client> [--period current|last|YYYY-MM-DD]`: billable hours per session and day.
- `hours <client> <session> <YYYY-MM-DD> <hours|reset>`: changes one entry's billable hours.
- `make <client> <timesheet|report|invoice|all> [--period current|last|YYYY-MM-DD]`: writes the documents to ~/Workstamp/<client>/ and prints their paths.
- `verify [invoice.json]`: checks that records are intact, or that an invoice matches them.

Steps:
1. If the user named no client, run `client`. Run `log --client none`; if sessions are unassigned, ask the user who each is for and record it with `assign`.
2. Run `hours <client>` for the period and show the result. Ask whether any hours should change before making documents; change them with `hours`.
3. Sessions without a summary show tool and file counts. Offer to summarize sessions from this conversation with the summary skill; you cannot summarize other sessions from their records, which hold no content.
4. Run `make` and tell the user where the files are.

When explaining verification, say exactly this much: it shows the records have not changed since the document was made and that the document lists exactly them. It does not show that the work was correct, that the hours were justified, or that all work was recorded.
