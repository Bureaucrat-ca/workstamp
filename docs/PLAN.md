# Plan to Reddit-ready

Reddit-ready = a developer who clicks an ad can install the plugin in their agent, get a useful
record after one session, read a verifiable report, and pay for invoices, all working.

## 1. Recorder (open source)
- Hook handler: SessionStart, UserPromptSubmit, PostToolUse, Stop, SessionEnd payloads →
  `~/.workstamp/records/YYYY-MM/<session>.jsonl` (time, event, tool name, files touched,
  command names; no file contents, no prompts).
- Secret stripping before write (keys, tokens, URLs with credentials, .env values).
- Active time: gaps over 10 minutes between events are idle.
- Hash chain: each record hashes the previous; `chain.log` holds heads.
- CLI: `workstamp log | summary | report | verify | client | export`.
- Summaries: the agent writes them through a skill (`/workstamp:summary`), stored beside the
  session; editable.
- Manifests: Claude Code and Codex first (same hook events), then Copilot CLI, Gemini CLI.
- Tests: fixtures of real hook payloads from each agent; chain tamper tests; redaction tests.

## 2. Site
- workstamp.dev on Vercel; DNS at Namecheap; support@ forwarding.
- GA4 property behind consent; UTM kept for Reddit attribution.
- README as a standalone landing page; icon, social preview, screenshots.

## 3. Paid
- Account by email link (Resend), no password. Created only when someone upgrades.
- Stripe: own account "workstamp" (sandbox first), Managed Payments like Orbitless, products
  Solo and Team, monthly and yearly, customer portal.
- License: the CLI gets a signed token; paid commands check it locally.
- Sync: client encrypts (age-style X25519 + ChaCha20-Poly1305) to the owner key and client keys;
  API stores ciphertext in S3, chain heads in DynamoDB.
- Timestamp: API signs chain heads with a KMS key; `verify` checks the signature offline with the
  published public key.
- Invoices: PDF from the report, payment link via Stripe; client verify link shows the seal check.

## 4. Launch checks
- End-to-end: install from the marketplace in Claude Code and Codex, run a session, see the record.
- Purchase in sandbox, then one real purchase and refund (owner).
- Publish `workstamp` to npm (name is free) so `npx workstamp` works; the docs use it.
- Make the repo public (owner approves).
- Experiment file for the Reddit campaign with its decision rule.
