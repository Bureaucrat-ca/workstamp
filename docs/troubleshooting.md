# Troubleshooting

Start with: "Show my Workstub status." The agent runs the helper's `status`, which reports
recording, sign-in, sync, record integrity and unassigned sessions.

To run it yourself, from the plugin's folder:

```sh
sh bin/workstub status                                                    # macOS, Linux
powershell -NoProfile -ExecutionPolicy Bypass -File bin\workstub.ps1 status   # Windows
```

## Nothing is recorded

| Check | Fix |
| --- | --- |
| Started a new session since installing? | Recording starts with the next session. |
| Codex: hooks trusted? | Open Codex, type `/hooks`, trust Workstub's hooks. |
| Plugin enabled? | Claude Code: `/plugin`. Codex: `codex plugin list`. |
| The [Workstub folder](plugin.md#where-it-keeps-its-files)'s `records` has files? | If not, the hooks aren't running; reinstall the plugin. |

## The helper won't download

On first use the plugin downloads its helper from this repository's releases into the
[Workstub folder](plugin.md#where-it-keeps-its-files)'s `bin` and checks it against the plugin's own `bin/SHA256SUMS`.

| Message | Meaning and fix |
| --- | --- |
| `couldn't download …` | No network, or GitHub blocked by a proxy or firewall. Allow `github.com` and `objects.githubusercontent.com`, then retry. |
| `checksum mismatch …; not running it` | The download was altered or incomplete. Nothing was run. Retry; if it persists, [report it](../SECURITY.md). |
| `no checksum for … in …/SHA256SUMS` | No helper for this version and system. Update the plugin. |
| `its TLS certificate isn't trusted on this computer` | A VPN, proxy or antivirus is inspecting secure connections. Its certificate authority must be trusted by the system (macOS Keychain, Windows certificate store, or Linux's CA bundle); the helper uses what the Mac's keychains trust. Or point `NODE_EXTRA_CA_CERTS` at it. A proxy is used from `HTTPS_PROXY`. |
| `needs curl or wget` / `needs sha256sum, shasum or openssl` | Install one of them (macOS and most Linux systems have them). |
| `this system isn't supported` / `this processor isn't supported` | Supported: macOS and Linux on x64 or arm64, Windows 64-bit. |

## Windows

- No Git Bash or WSL needed: the hooks run the PowerShell recorder (`hooks/record.ps1`) under
  Windows PowerShell 5.1 or PowerShell 7.
- The helper runs with `-ExecutionPolicy Bypass` for that one process; your execution policy is
  unchanged. If your organization blocks this by policy, the helper can't run (recording still
  works).
- Antivirus may hold the first download of `workstub-windows-x64.exe`. Allow it, then retry.

## Not signed in

`status` says `Account: not signed in`, or the agent can't reach your account:

1. Ask: "Sign Workstub in on this computer." Complete the sign-in in the browser that opens.
   That one sign-in is also your agent's: the plugin gives its connection to your account a
   token from this computer's sign-in.
2. Claude Code: if the agent still can't use your account, run `/mcp`, choose `workstub` and
   reconnect (or sign in there, which works too).
3. No browser on this machine? The helper prints the sign-in link; open it on any browser.

Signed out, Workstub keeps recording locally and sends nothing.

## Sessions don't sync

| Symptom | Fix |
| --- | --- |
| `status` shows sync behind | Ask "Sync Workstub now." Errors are in `sync.log` in the [Workstub folder](plugin.md#where-it-keeps-its-files). |
| "This computer's record key changed" | Give the agent this computer's recovery code ("Use my Workstub recovery code …"). Lost it? Start over with a new key: this computer's encrypted copies on the account are deleted and resent; other computers', and hours, clients and settings, stay. |
| "Recorded on another computer" | That session's record and chat can only be read on the computer that recorded it. |
| Offline | Recording continues; sync runs again after the next session. |

## Hours look wrong

- Hours are active time: your own pauses over ten minutes are left out (the agent's working time
  counts, up to two hours at a stretch), each entry exact, each client's day rounded to the quarter hour.
- Two sessions at the same time are flagged; for one client the shared minutes are billed once.
- Change anything before you bill: "Bill 1.5 hours for Tuesday's session", or "Don't bill it."

## Status line doesn't show

- Ask: "Add my hours to the status line." Restart Claude Code or Codex.
- It shows the figures from the last sync. Sign in and sync first.
- Codex: the footer uses Codex's experimental custom status line; update Codex if it's missing.

## Still stuck

Open a [bug report](https://github.com/bureaucrat-ca/workstub/issues/new?template=bug.yml) with the
output of `status --json` (counts, dates and your email; no prompts, code or folders), or ask in
[Discussions](https://github.com/bureaucrat-ca/workstub/discussions). Account and billing:
[support@workstub.dev](mailto:support@workstub.dev).

## The folder moved

After updating from a version before 0.6.1, Workstub's files move from `~/.workstub` to the
[Workstub folder](plugin.md#where-it-keeps-its-files). Nothing to do; a few cases:

| Symptom | Meaning and fix |
| --- | --- |
| `~/.workstub` is still there, with a status line installed | It moves the next time the helper runs ("Show my Workstub status."), which also points the status line at the new folder. |
| The helper names files left in `~/.workstub` | Both folders had them, with different contents. The new folder's are in use; compare and delete the old ones. If it names `keys.json` or `account.json`, and the old one was the one in use, sign in again or enter your recovery code. |
| `~/.workstub` on another disk than the new folder | The hooks only rename; the helper copies across disks, checks the copy, then removes the old folder. |
| Setup is offered at every session start | Setup wasn't finished. Run `/workstub:setup`, or skip steps; finishing it stops the offer. Signing out brings it back. |

