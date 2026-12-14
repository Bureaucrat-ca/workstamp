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

Recording starts with your next session, signed in or not. In that session your agent offers to
set Workstub up (or run `/workstub:setup`): sign in once in the browser (Google or an emailed
code), say who the folder's work is for, and optionally import past sessions and add the status
line. Do this on each computer. The MCP server comes with the plugin, and the one sign-in is
your agent's too. In Claude Code, if the agent says it can't reach your account, run `/mcp`,
choose `workstub` and reconnect.

## Update

Setup offers to keep Workstub updated automatically in Claude Code (or ask your agent to run
`workstub autoupdate --on`). Codex can't update plugins by itself: when a newer release is out,
your agent tells you at the start of a session, with these commands.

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

4. Optionally, delete local data: the [Workstub folder](plugin.md#where-it-keeps-its-files) (records, settings, the recovery code
   file, the helper binary). From versions before 0.6.1, also `~/.workstub` and
   `~/Workstub/workstub-recovery-code.txt` if they are still there.

Removing the plugin doesn't delete your account. To download or delete it, see
[Account and data](account.md).
