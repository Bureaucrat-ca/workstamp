---
name: report
description: The user's Workstub hours, clients, earnings and documents: show or change recorded work, assign sessions, add work by hand, import past sessions, make, reissue and email invoices and timesheets.
---

Workstub has two parts:

- **The account**, through the `workstub` MCP server's tools: clients (`list_clients`, `update_client`, `delete_client`), a fixed fee's unpaid time (`list_unpaid_time`, `add_unpaid_time`, `remove_unpaid_time`), settings (`get_settings`, `update_settings`, also `hideAmounts` and `keepChats`), work (`list_entries`, `update_entry`, `add_entry`, `delete_entry`), `earnings`, documents (`preview_documents`, `make_documents`, `reissue_invoice`, `list_documents`), chat backups (`list_chats`, `delete_chat`, `delete_all_chats`), and `report_problem`. Use these for everything about hours, clients, money and documents. They come with the plugin and work on every account, free or Professional. Signing this computer in (`login`) signs them in too; where that isn't possible, the agent's own sign-in for the server opens in the browser.
- **This computer**, through the plugin's helper: `sh "${CLAUDE_PLUGIN_ROOT}/bin/workstub" <command>`; on Windows without `sh` (PowerShell), `powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}\bin\workstub.ps1" <command>`. On first use it downloads its binary from the GitHub release and checks its checksum; that can take a few seconds. Commands:
  - `status [--json]`: is it recording, is this computer signed in, is it syncing (and the last sync's error), are the records intact, how many sessions have no client yet; with `--json`, also the helper's version and OS.
  - `login`: signs this computer in, in the browser, so its sessions sync to the account. Without it, nothing recorded here reaches the account. `logout` stops it.
  - `sync`: sends new sessions now (it runs by itself after each session).
  - `import [--since YYYY-MM-DD] [--agent claude-code|codex] [--dry-run]`: what the transcripts Claude Code and Codex keep (Claude Code keeps about 30 days) have that Workstub didn't record: sessions from before Workstub, the part of a session before the plugin was installed, and anything missed while its hooks weren't running, including sessions still going. Marked imported, never counted twice. It also runs by itself in the background, so it's rarely needed.
  - `assign <session|latest> <client>` (`--none`: not client work; `--clear`: forget): who a session is for, when the session-start note asks. A name close to an existing client's is refused, naming it: ask the user, and add `--new` only if it really is another client.
  - `assign --computer <client>|several|none`: who this computer's work is for; its sessions without a choice of their own follow it. With no answer, it shows the current one.
  - `assign --folder <client>|--none|--clear [--cwd DIR]`: a rule for a folder, over the computer's answer. Only when the user asks for one ("this folder is for Acme").
  - `statusline --install` / `--uninstall`: today's hours and this cycle's unbilled amount in Claude Code's status line, after the user's own status line if they have one. It reads what the last sync kept and never uses the network.
  - `statusline --install --codex` / `--uninstall --codex`: the same line in Codex's footer. Ask first: it edits `~/.codex/config.toml` (marked lines, put back exactly on uninstall) and, while on, replaces Codex's built-in footer items. The user restarts Codex to see it.
  - `sessions`, `session <id>`, `chat <id>`: find a past session and read back its timeline or what was said: see the review skill.
  - `key`: the recovery code for this computer's record key, needed only to restore it after Workstub is installed again here. Run by you, it never shows the code: it saves it to a file only the user can read and says where. To see the code, the user runs the same command in their own terminal (give them the full command, with the plugin's path). Never ask the user to paste the code into this conversation; they enter it themselves (`key --use <code>`, in their own terminal).

Examples:
- "How much have I made this month?": `earnings`.
- "Mark that as not billable": `list_entries` for the day, then `update_entry` with `billable: false`.
- "Add a 2h call with Acme yesterday": `add_entry`.
- "I took Friday afternoon off unpaid": `add_unpaid_time` for the fixed-fee client, that Friday's date and 4 hours (a full day is 8). Not an entry: it comes off the fee. If it says `pending`, that month's invoice was already made: offer `reissue_invoice`.
- "Who are these sessions for?": `list_entries` with `client: "none"`, ask the user, then `update_entry` with `client`.
- "Import my past sessions": helper `import --dry-run`, show what would come in, then `import` (sessions already recorded or imported are skipped). If it says some aren't assigned, ask who they are for (if this computer has no answer yet, ask who this computer's work is for: `assign --computer`).
- "Set up Workstub": the setup skill (/workstub:setup).
- "Report this to Workstub" or "Tell Workstub sync is broken": helper `status --json`, then `report_problem` with what happened in the user's words, `helper.version`, `helper.os` and `sync.lastError.message` if there is one. Say they'll get a reply at their account's email.
- "Delete my chat backups": `list_chats`, show them, ask the user, then `delete_chat` (one) or `delete_all_chats` with `confirm: true`. Deleting needs no plan.
- "Make the November invoice and email it to the client": Workstub emails documents only to the user. Say so, then `make_documents` with `send: "me"` so they can forward them.
- "How did this month go?" or "Which client pays best?": `analytics` for the dates.
- "Resend Acme's November documents": `make_documents` for the same dates with `send: "me"` (the invoice keeps its number); `list_documents` shows what was made and emailed.
- "Email me Acme's documents two days before the month ends": `update_client` with `cycle: "month"` and `sendDaysBefore: 2`.

Steps for documents:
1. If no client was named, `list_clients`. Check for unassigned work with `list_entries` (`client: "none"`) and ask who it is for.
2. `preview_documents` for the period; show the hours and total. Ask whether any hours should change; change them with `update_entry`. With `files: true` the preview comes as PDFs marked PREVIEW, to look at.
3. Sessions without a summary show tool and file counts. Describe them first with the describe skill (this conversation and sessions recorded on this computer); for others, read what was done with the review skill (`chat <short id>`), then `update_entry` with a `description`.
4. `make_documents`. Only add `send: "me"` when the user asked to have them emailed. Without Workstub Professional it answers with a message for the user (what their work comes to and the link to upgrade): show it as it is, without adding to it.

If the MCP tools aren't there, or answer that the user isn't signed in, run the helper's `status`: if this computer isn't signed in, `login`. If the tools still aren't there after that, the user reconnects the workstub server (in Claude Code: /mcp).

When explaining verification, say exactly this much: it shows the records have not changed since the document was made and that the document lists exactly them. It does not show that the work was correct, that the hours were justified, or that all work was recorded.
