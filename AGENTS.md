# Workstub

A command-line utility and app that record coding-agent sessions locally and turn them into
timesheets, work reports and invoices, with an optional paid service that makes and delivers them
by email, plus the app, an MCP server and an API on the account. Bureaucrat Inc. Repo
`bureaucrat-ca/workstub`, site https://workstub.dev.

## Positioning

A developer utility with a commercial service, not an invoicing SaaS and not an AI startup.
For independent developers and contractors who bill clients for work done with coding agents.
"Install it once. Get your paperwork automatically." Sell the recurring deliverables, not
access to software. No dashboards or accounting features unless customers ask for them.

Never claim verification proves the work was correct, the hours justified, or that everything
was recorded. It shows records unchanged since a time, and that an invoice references exactly them.

## Free and paid

Free (MIT), no account, offline: recording, `import` (past sessions rebuilt from the agents'
transcripts, marked as imported), secret stripping, hash chains, summaries, clients
and assignments, `log`, `hours`, `entries`/`edit`/`add` (manual entries), `make` (timesheet .xlsx,
report and invoice PDFs, in en/fr/es, with taxes and per-client terms), `verify`, and
`workstub app` (the app on 127.0.0.1).

Workstub Professional, US$19/month, 30 days free with card upfront (Stripe lookup key
`pro_month`): every session syncs to the account; scheduled delivery by email to the
contractor, optional client copy after a 48-hour review, documents emailed on demand (to me or
the client, 50 a day); the app at workstub.dev/app; the MCP server at workstub.dev/mcp (OAuth
browser sign-in); the /v1 API (`lib/api.mjs`) with API keys from the account page; a hidden
proof in every document (Workstub signature + RFC 3161 timestamp), checked at /verify.

## Layout

- `hooks/record.sh` + `hooks/record.awk`: the recorder, POSIX sh and awk only. The only place
  that decides what is kept. `hooks/record.ps1` is the same recorder for native Windows (Windows
  PowerShell 5.1+, no Git Bash or WSL), held to the same bytes by `tests/recorder-golden.test.mjs`
  (cases in `tests/fixtures/recorder/`): change both together. Manifests: `hooks/claude-hooks.json`, `hooks/codex-hooks.json`,
  `.claude-plugin/`, `.codex-plugin/`, `.agents/plugins/`.
- `bin/workstub`: sh launcher that downloads the release binary (`bin/workstub.ps1` on Windows); `bin/workstub.mjs`: the CLI.
- `lib/`: sessions and chains, periods (`deliver.mjs`), documents (`documents.mjs`, `pdf.mjs`,
  `xlsx.mjs`, no dependencies), delivery (`run.mjs`), account and tokens.
- `lib/api.mjs`: the /v1 API router, the same on this computer (`lib/app-server.mjs`) and the
  account (`server/book-cloud.mjs`); the app, CLI, MCP server and plugin all go through it.
- `server/`: the paid service (`app.mjs`, one handler with injected deps; AWS Lambda + DynamoDB + SES
  in ca-central-1, Stripe). `mcp.mjs` + `oauth.mjs`: the MCP server and its sign-in.
  `server/dev.mjs --fake` runs it locally with fakes.
- `site/`: workstub.dev (static, Vercel); `site/app.html` is the app. `skills/`: agent slash commands.
- `tests/`: unit tests (`npm test`); `tests/blackbox/` drives the real CLI, hooks and site
  (`npm run blackbox`).

## Promises

- Records live in `~/.workstub` as plain JSONL. No code, prompts or file contents leave the
  machine, except chats a Professional user opts to keep (`--keep-chats`), encrypted with their
  record key so we can't read them. Professional syncs settings, clients and one entry per session and day (times, hours,
  summary, client, a hash of the folder, never the folder); full records go encrypted with a key
  only the user holds.
- What the account keeps, and nothing more: email (and Stripe's billing), business details,
  clients, assignments, entries, edits and manual entries, invoice numbers, the list of documents
  made and to whom they were sent, devices' public keys, hashes of API keys and MCP tokens,
  encrypted records, rate counters. Delivery emails are sent and not kept. Users can
  download or delete it any time; it's deleted 90 days after a plan ends.
- No tracking without consent (GA4 after Accept only).
- The free utility is never crippled to sell the paid service.

## Rules

- Never print or commit secrets. `.env` is git-ignored.
- Ask the owner before spending money, changing prices, changing what leaves the device, or
  publishing.
- Done means tested, committed with why and how it was proven, pushed, deployed and checked.
