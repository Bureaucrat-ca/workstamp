# Workstamp

A command-line utility that records coding-agent sessions locally and turns them into
timesheets, work reports and invoices, with an optional paid service that delivers them by
email. Bureaucrat Inc. Repo `bureaucrat-ca/workstamp`, site https://workstamp.dev.

## Positioning

A developer utility with a commercial service, not an invoicing SaaS and not an AI startup.
For independent developers and contractors who bill clients for work done with coding agents.
"Install it once. Get your paperwork automatically." Sell the recurring deliverables, not
access to software. No dashboards or accounting features unless customers ask for them.

Never claim verification proves the work was correct, the hours justified, or that everything
was recorded. It shows records unchanged since a time, and that an invoice references exactly them.

## Free and paid

Free (MIT), no account, offline: recording, secret stripping, hash chains, summaries, `log`,
`hours`, `make` (timesheet .xlsx, report and invoice PDFs), `verify`.

Workstamp Professional, US$29/month, 30 days free with card upfront (Stripe lookup key
`pro_month`): scheduled delivery by email to the contractor, optional client copy after a
48-hour review, stamped invoices, encrypted client links.

## Layout

- `hooks/record.sh` + `hooks/record.awk`: the recorder, POSIX sh and awk only. The only place
  that decides what is kept. Manifests: `hooks/claude-hooks.json`, `hooks/codex-hooks.json`,
  `.claude-plugin/`, `.codex-plugin/`, `.agents/plugins/`.
- `bin/workstamp`: sh launcher that downloads the release binary; `bin/workstamp.mjs`: the CLI.
- `lib/`: sessions and chains, periods (`deliver.mjs`), documents (`documents.mjs`, `pdf.mjs`,
  `xlsx.mjs`, no dependencies), delivery (`run.mjs`), account and tokens.
- `server/`: the paid API (`app.mjs`, one handler with injected deps; AWS Lambda + DynamoDB + SES
  in ca-central-1, Stripe). `server/dev.mjs --fake` runs it locally with fakes.
- `site/`: workstamp.dev (static, Vercel). `skills/`: agent slash commands.
- `tests/`: unit tests (`npm test`); `tests/blackbox/` drives the real CLI, hooks and site
  (`npm run blackbox`).

## Promises

- Records live in `~/.workstamp` as plain JSONL. No code, prompts or file contents leave the
  machine. What Professional sends is the documents themselves, by email, and invoices the user
  shares, encrypted on the device.
- We keep no customer data we would have to secure: account email (Stripe), encrypted links,
  rate counters. Delivery emails are sent and not kept.
- No tracking without consent (GA4 after Accept only).
- The free utility is never crippled to sell the paid service.

## Rules

- Never print or commit secrets. `.env` is git-ignored.
- Ask the owner before spending money, changing prices, changing what leaves the device, or
  publishing.
- Done means tested, committed with why and how it was proven, pushed, deployed and checked.
