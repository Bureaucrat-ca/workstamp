# Workstamp

Open-source plugin for coding agents that records sessions locally, writes client-ready work
summaries and creates invoices backed by verifiable activity records. Bureaucrat Inc.
Repo `bureaucrat-ca/workstamp` (private until launch), site https://workstamp.dev.

## Positioning

An open-source developer utility with a commercial offering, not an AI startup and not an
invoicing SaaS. Audience: independent developers, contractors and technical consultants who use
coding agents for client work. Practical, credible, developer-native. AI is not the brand.

- Headline: "Your coding sessions, ready to invoice."
- Never claim the seal proves the work was correct, the hours justified, or that everything was
  recorded. It proves: records unchanged since the stamped time, existed by then, and the invoice
  references exactly them.
- Look (revised 2026-12-13): light first, warm off-white, ledger-green ink (#0a7a52) and a rubber-stamp
  mark (double ring and tick). Schibsted Grotesk for headings and the wordmark, Inter for body;
  monospace only for commands. No terminal look, nested cards, badges or extra borders. The
  signature: messy session notes stamped into a clean invoice. Nothing from Orbitless (no retro, manuals,
  dry jokes about AI).

## What is free and what is paid

Free and open source (MIT), useful on its own, no account:
recording through agent hooks, secret stripping, local hash chain, local summaries, `log`,
`report` (Markdown, CSV), local `verify`.

Paid (Solo $19 / Team $49 per seat, price test against $29 / $59; yearly = 2 months free):
encrypted sync, signed timestamps of chain heads, client-ready invoices and reports (PDF),
payment links, clients and projects, client verify links; Team adds seats and integrations.

## Promises

- Records live in `~/.workstamp` as plain JSONL. No code, prompts or file contents leave the
  machine. Synced data is encrypted on the device; the server holds ciphertext and chain heads.
- No customer data we would have to secure (no SOC 2 budget): ciphertext only, plus account
  email, billing and chain heads.
- No tracking without consent (GA4 after Accept only).
- The open-source recorder is never crippled to sell the paid plan.

## Layout (planned)

- `plugin/`: the recorder. Node, no dependencies. `hooks/` shared by every agent, one manifest
  per agent (`.claude-plugin/`, `.codex-plugin/`, Copilot, `gemini-extension.json`), `skills/`
  for slash commands, `bin/workstamp` CLI.
- `site/`: workstamp.dev (static, Vercel).
- `api/`: paid features (AWS Lambda + DynamoDB + S3 + KMS signing, ca-central-1, CDK).
- `tests/`: unit tests per module, end-to-end tests that run real hook payloads through the CLI.

## Rules

- Never print or commit secrets. `.env` is git-ignored; `scripts/sync_env_secrets.py` keeps it in
  Secrets Manager `workstamp/env`.
- Ask the owner before spending money, changing prices, changing what leaves the device, or
  publishing (making the repo public, marketplace listings, ads).
- Done means tested, committed with why and how it was proven, pushed, deployed and checked.
