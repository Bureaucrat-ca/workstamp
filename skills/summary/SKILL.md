---
name: summary
description: Write a short client-facing summary of the work done in this coding session and save it to the Workstamp record. Use when the user asks to summarize the session for a client, timesheet or invoice, or runs /workstamp:summary.
---

Write a summary of what this session accomplished, for the client who will pay for it:

- One line first, under 80 characters: the outcome, in plain words a non-developer understands ("Fixed duplicate charges when a payment is retried").
- Optionally 1 to 3 more lines with what changed and how it was checked.
- Describe results, not process. No file paths unless they matter to the client. No secrets, credentials, customer data or internal URLs.
- Only claim what actually happened in this session.

Show the summary to the user and save it with:

```sh
node "${CLAUDE_PLUGIN_ROOT}/bin/workstamp.mjs" summary latest --cwd "$PWD" "<the summary>"
```

If the user asked for changes, save the revised text the same way; the latest save wins.
