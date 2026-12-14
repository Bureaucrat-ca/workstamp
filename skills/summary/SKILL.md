---
name: summary
description: Write a short client-facing summary of the work done in this coding session and save it to the Workstub record. Use when the user asks to summarize the session for a client, timesheet or invoice, or runs /workstub:summary.
---

Write a summary of what this session accomplished, for the client who will pay for it:

- One line first, under 80 characters: the outcome, in plain words a non-developer understands ("Fixed duplicate charges when a payment is retried").
- Optionally 1 to 3 more lines with what changed and how it was checked.
- Describe results, not process. No file paths unless they matter to the client. No secrets, credentials, customer data or internal URLs.
- Only claim what actually happened in this session.

Show the summary to the user and save it with the text on stdin, exactly in this form (the quoted
`'WORKSTUB_SUMMARY'` keeps the shell from reading anything in it; never put the summary in the
command line itself):

```sh
sh "${CLAUDE_PLUGIN_ROOT}/bin/workstub" summary latest --cwd "$PWD" --stdin <<'WORKSTUB_SUMMARY'
<the summary>
WORKSTUB_SUMMARY
```

On Windows without `sh` (PowerShell), in a single-quoted here-string (its closing `'@` starts a
line), piped in as UTF-8:

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
@'
<the summary>
'@ | powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}\bin\workstub.ps1" summary latest --cwd "$PWD" --stdin
```

If the user asked for changes, save the revised text the same way; the latest save wins.
