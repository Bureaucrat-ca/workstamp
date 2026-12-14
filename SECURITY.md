# Security

## Reporting a vulnerability

Report privately, not in public issues:

- [GitHub private vulnerability reporting](https://github.com/bureaucrat-ca/workstub/security/advisories/new), or
- email [support@workstub.dev](mailto:support@workstub.dev) with "Security" in the subject.

Include steps to reproduce and the plugin version (`.claude-plugin/plugin.json`). We reply within
a few days and credit reporters who want it.

## Supported versions

The latest release. The plugin updates through your agent's plugin manager.

## Scope

In scope: this repository (recorder, helper, skills, manifests), workstub.dev, its API and MCP
server, and the documents' proofs.

Security bugs include:

- the recorder storing prompts, replies, code, file contents, command output, full commands, or
  anything that looks like a secret;
- anything leaving the computer beyond what [docs/account.md](docs/account.md) lists;
- reading another account's data, or forging or altering a document so it still verifies;
- the launchers running a helper binary that doesn't match the plugin's `bin/SHA256SUMS`.

## How it is built

- **Recorder** (`hooks/record.sh` + `record.awk`, or `hooks/record.ps1` on Windows): runs as a
  hook, writes only to `~/.workstub`, makes no network requests. On a signed-in computer it starts
  the helper's `sync` in the background after sessions.
- **Helper**: a reproducible build (pinned Bun), rebuilt by GitHub Actions from the tagged source
  (`.github/workflows/release.yml`) and attached to the release only if it matches the checksums
  committed in the plugin (`bin/SHA256SUMS`). The launchers (`bin/workstub`, `bin/workstub.ps1`)
  download it over HTTPS and refuse to run it unless its SHA-256 is in the plugin's own
  `bin/SHA256SUMS`; the release's files are never trusted on their own.
- **Sync**: full records are encrypted (AES-256-GCM) with each computer's own record key, which never leaves
  it; each entry is signed with the computer's Ed25519 key.
- **Documents** (Professional): signed by Workstub and timestamped by an independent RFC 3161
  authority; checked in the browser at workstub.dev/verify.
