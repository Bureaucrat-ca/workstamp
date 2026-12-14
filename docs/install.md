# Install, update and uninstall

Requirements: Claude Code or Codex, on macOS, Linux or Windows (64-bit). No Node.js. The helper is
downloaded with `curl` or `wget` on macOS and Linux, and with PowerShell on Windows.

## Install

### Claude Code

Send these as two separate prompts:

```
/plugin marketplace add bureaucrat-ca/workstub
/plugin install workstub@workstub
```

### Codex

In a terminal:

```sh
codex plugin marketplace add bureaucrat-ca/workstub
codex plugin add workstub@workstub
```

Then open Codex, type `/hooks` and trust Workstub's hooks. Codex doesn't run untrusted hooks, so
nothing is recorded until you do.

### Sign in

Recording starts with your next session, signed in or not. To sync to your account, ask your
agent:

```
Sign Workstub in on this computer.
```

Your browser opens; sign in with Google or an emailed code. Do this on each computer. In Claude
Code, if the agent says it can't reach your account, run `/mcp`, choose `workstub` and sign in.

## Update

### Claude Code

```
/plugin marketplace update workstub
/plugin update workstub@workstub
```

### Codex

```sh
codex plugin marketplace upgrade workstub
codex plugin add workstub@workstub
```

Restart the agent after updating. The helper matching the new version is downloaded on first use.
Your records, sign-in and record key are kept.

## Uninstall

1. If you added the status line, ask your agent to remove it first. It restores your previous
   status line exactly.
2. Optionally, ask your agent to sign this computer out of Workstub.
3. Remove the plugin.

   Claude Code:

   ```
   /plugin uninstall workstub@workstub
   /plugin marketplace remove workstub
   ```

   Codex:

   ```sh
   codex plugin remove workstub@workstub
   codex plugin marketplace remove workstub
   ```

4. Optionally, delete local data: `~/.workstub` (records, settings, the helper binary). If you
   saved a recovery code to `~/Workstub/workstub-recovery-code.txt`, delete it too.

Removing the plugin doesn't delete your account. To download or delete it, see
[Account and data](account.md).
