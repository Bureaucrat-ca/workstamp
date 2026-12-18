# Workstub

A coding-agent plugin that records sessions locally and syncs them to a Workstub account, where
the agent (MCP server), scripts (API) and the app work with hours, clients and earnings; the paid
plan makes, proves and delivers timesheets and invoices. Bureaucrat Inc. Repo
`bureaucrat-ca/workstub`, site https://workstub.dev.

## Positioning

A developer utility with a commercial service, not an invoicing SaaS and not an AI startup.
For independent developers and contractors who bill clients for work done with coding agents.
"Install it once. Get your paperwork automatically." Sell the recurring deliverables, not
access to software. No dashboards or accounting features unless customers ask for them.

Never claim verification proves the work was correct, the hours justified, or that everything
was recorded. It shows records unchanged since a time, and that an invoice references exactly them.

## Free and paid

Free (MIT recorder + a free account, no card): recording, `import` (past sessions rebuilt from
the agents' transcripts, marked as imported), secret stripping, hash chains, summaries,
assignments; sign-in (Google or emailed code), sync from every computer, the MCP server at
workstub.dev/mcp (OAuth browser sign-in) and the /v1 API (`lib/api.mjs`) with API keys, earnings,
the status line, and document previews (`preview: "files"`: PDFs marked PREVIEW, no proof, no
number, not kept). 1 GB of records per account; 2000 requests a day (sync apart: 20,000).

Workstub Professional, US$19/month, charged at once, no trial (Stripe lookup key `pro_month`):
documents made on the account (timesheet .xlsx and invoice PDF, en/fr/es, taxes and
per-client terms) with a hidden proof (Workstub signature + RFC 3161 timestamp, checked at
/verify); one email to the contractor per client billing cycle (both documents, the total,
a few numbers; up to 14 days early), documents emailed on demand (50 a day), never to clients;
the app at workstub.dev/app with its Overview and Analytics (lib/earnings.mjs, lib/stats.mjs); opt-in
encrypted chat backup. Without it, making documents answers 402 with the conversion message
(`server/offer.mjs`). Documents are made only on the server: there is no gate in public code.
After a plan ends: recording, sync, MCP, API, export and delete stay; the documents list
and ledger are deleted after 90 days.

## Layout

- `hooks/record.sh` + `hooks/record.awk`: the recorder, POSIX sh and awk only. The only place
  that decides what is kept. `hooks/record.ps1` is the same recorder for native Windows (Windows
  PowerShell 5.1+, no Git Bash or WSL), held to the same bytes by `tests/recorder-golden.test.mjs`
  (cases in `tests/fixtures/recorder/`): change both together. Manifests: `hooks/claude-hooks.json`, `hooks/codex-hooks.json`,
  `.claude-plugin/`, `.codex-plugin/`, `.agents/plugins/`.
- `bin/workstub`: sh launcher that downloads the release binary (`bin/workstub.ps1` on Windows); `bin/workstub.mjs`: the
  plugin's helper (status, login, logout, sync, import, statusline, key, assign, summary, setup, token), run by
  the hooks and skills, never installed on PATH. It imports no document code. See
  `docs/helper-design.md`.
- `lib/`: sessions and chains, periods (`deliver.mjs`), documents (`documents.mjs`, `pdf.mjs`,
  `xlsx.mjs`, `paperwork.mjs`, no dependencies, used by the server), account and tokens, sync,
  earnings (`earnings.mjs`, `earnings-text.mjs`), the status line cache and install
  (`statusline.mjs`).
- `lib/api.mjs`: the /v1 API router, on the account (`server/records.mjs`) and, for tests, on a
  local book (`lib/book-local.mjs`); the app, the MCP server and scripts all go through it.
- `server/`: the paid service (`app.mjs`, one handler with injected deps; AWS Lambda + DynamoDB + SES
  in ca-central-1, Stripe). `mcp.mjs` + `oauth.mjs`: the MCP server and its sign-in; `offer.mjs`: the upgrade message.
  `server/dev.mjs --fake` runs it locally with fakes.
- `site/`: workstub.dev (static, Vercel); `site/app.html` is the app. `skills/`: agent slash commands.
- `tests/`: unit tests (`npm test`); `tests/blackbox/` drives the real helper, hooks, MCP server,
  API and site (`npm run blackbox`).

## Promises

- Records live in the Workstub folder (`lib/home.mjs`: `~/Library/Application Support/Workstub`,
  `~/.local/share/workstub`, `%APPDATA%\Workstub`; `~/.workstub` before 0.6.1) as plain JSONL. No code, prompts or file contents leave the
  machine, except chats a Professional user opts to keep (`keepChats`), encrypted with their
  record key so we can't read them. A signed-in computer (free or Professional) syncs settings, clients and one entry per session (or task) and day (times, hours,
  summary or task line, client, a hash of the folder, never the folder); full records go encrypted with a key
  only the user holds.
- What the account keeps, and nothing more: email (and Stripe's billing), business details,
  clients, assignments, entries, edits and manual entries, invoice numbers, the list of documents
  made and when they were emailed, devices' public keys, the helper version that sent each session, hashes of API keys and MCP tokens,
  encrypted records, rate counters. Delivery emails are sent and not kept. Users can
  download or delete it any time. It's kept while the account exists; the documents list
  and ledger are deleted 90 days after a plan ends.
- GA4 only after a yes in the EU/EEA, UK, Switzerland, Québec and unknown places (site/api/geo.js); elsewhere on until turned off (the switch on /privacy). Never with GPC or Do Not Track.
- Recording, sync, your records, the MCP server, the API, export and delete are never held back
  to sell Professional, during or after a plan. Documents (and their previews' watermark) are
  the paid line.

## Rules

- Never print or commit secrets. `.env` is git-ignored.
- Ask the owner before spending money, changing prices, changing what leaves the device, or
  publishing.
- Done means tested, committed with why and how it was proven, pushed, deployed and checked.
