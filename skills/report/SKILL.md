---
name: report
description: Show recorded Workstamp sessions or write a client work report (Markdown and CSV) from them. Use when the user asks for their hours, a timesheet, a work log, or a report or invoice for a client, or runs /workstamp:report.
---

Workstamp's CLI is at `node "${CLAUDE_PLUGIN_ROOT}/bin/workstamp.mjs"`. Commands:

- `log [--since YYYY-MM-DD] [--client name]`: recorded sessions with active time.
- `client add <name> <path> [--rate N]`: sessions whose folder is under <path> belong to <name>.
- `client list`
- `report --client <name> [--since d] [--until d] [--out file.md]`: writes a Markdown report and CSV.
- `verify [report.md]`: checks that records are intact and that a report matches them.

Steps:
1. If the user named no client, run `client list`. If there are none, ask which folder belongs to which client and add them with `client add`.
2. Run `log` for the period and show the result.
3. Sessions without a summary show tool and file counts. Offer to summarize sessions from this conversation with the summary skill; you cannot summarize other sessions from their records, which hold no content.
4. Run `report` and tell the user where the files are.

When explaining verification, say exactly this much: it shows the records have not changed since the report and that the report lists exactly them. It does not show that the work was correct, that the hours were justified, or that all work was recorded.
