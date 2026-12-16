// The documentation pages of workstub.dev: site/docs.html (the index) and one page per topic in
// site/docs/<slug>.html, served at /docs and /docs/<slug>. They share a header, a sidebar (a menu
// on phones) and a footer, so they are written from here: edit this file, then run
//   node scripts/docs-site.mjs
// tests/docs-site.test.mjs fails when the pages and this file disagree.
// The truth is the product and docs/*.md: nothing here may say more than they do.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const GH = "https://github.com/bureaucrat-ca/workstub";
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// A code block (copyable once the page's script runs).
const pre = (code) => `<pre><code>${esc(code.trim())}</code></pre>`;
const table = (head, rows) => `<div class="scroll"><table class="stack">\n<tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>\n${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("\n")}\n</table></div>`;

// The sidebar's groups, in reading order; prev and next follow it.
export const GROUPS = [
  ["Get started", ["install", "claude-code", "codex", "first-session"]],
  ["Using Workstub", ["recording", "tasks", "clients", "status-line", "documents"]],
  ["Reference", ["cli", "mcp-api"]],
  ["Your data", ["sync", "integrity", "encryption", "account"]],
  ["Help", ["troubleshooting", "uninstall"]],
];

// The anchors of the old one-page docs (/docs#install …), and where each now lives.
export const OLD_ANCHORS = {
  install: "/docs/install", ask: "/docs/first-session#ask", clients: "/docs/clients", free: "/docs/account#plans",
  mcp: "/docs/mcp-api#mcp", api: "/docs/mcp-api#api", helper: "/docs/cli", statusline: "/docs/status-line",
  documents: "/docs/documents", hours: "/docs/recording#hours", recorded: "/docs/recording#recorded",
  verify: "/docs/integrity", sync: "/docs/sync", data: "/docs/account#data",
};

export const PAGES = {
  install: {
    title: "Installation",
    lead: "Install the plugin in Claude Code or Codex. Recording starts with your next session.",
    body: `
<h2 id="requirements">Requirements</h2>
<p>Claude Code or Codex, on macOS, Linux or Windows (64-bit). No Node.js, and nothing else to install: the plugin downloads its small helper on first use (with <code>curl</code> or <code>wget</code> on macOS and Linux, PowerShell on Windows) and checks it against the checksums that ship with it.</p>
<h2 id="claude-code">Claude Code</h2>
<p>Send these as two separate prompts:</p>
${pre("/plugin marketplace add bureaucrat-ca/workstub\n/plugin install workstub@workstub")}
<p><a class="tap" href="/docs/claude-code">More on Claude Code</a></p>
<h2 id="codex">Codex</h2>
<p>In a terminal:</p>
${pre("codex plugin marketplace add bureaucrat-ca/workstub\ncodex plugin add workstub@workstub")}
<p>Then open Codex, type <code>/hooks</code> and trust Workstub's hooks. Codex doesn't run untrusted hooks, so nothing is recorded until you do. <a href="/docs/codex">More on Codex</a></p>
<h2 id="sign-in">Sign in</h2>
<p>In your next session, your agent offers to set Workstub up, or run <code>/workstub:setup</code>. One browser sign-in (Google or an emailed code, no password, no card) is this computer's and your agent's. Do it on each computer you work on. <a href="/docs/first-session">Your first session</a></p>
<h2 id="update">Update</h2>
<p>Claude Code can keep Workstub updated by itself: setup offers it. Codex can't update plugins by itself; your agent tells you when a new version is out. Restart the agent after updating. Your records, sign-in and record key are kept.</p>`,
  },
  "claude-code": {
    title: "Claude Code",
    lead: "The plugin, its slash commands and its connection to your account in Claude Code.",
    body: `
<h2 id="install">Install</h2>
<p>Send these as two separate prompts:</p>
${pre("/plugin marketplace add bureaucrat-ca/workstub\n/plugin install workstub@workstub")}
<p>Recording starts with your next session. In it, your agent offers to set Workstub up.</p>
<h2 id="commands">Slash commands</h2>
${table(["Command", "What it does"], [
  ["<code>/workstub:setup</code>", "Sets Workstub up on this computer: sign-in, who its work is for, past sessions, status line."],
  ["<code>/workstub:describe</code>", "Writes the client-facing line for the current session, or for sessions without one."],
  ["<code>/workstub:review</code>", "Looks back at a past session to check what was done."],
  ["<code>/workstub:report</code>", "Everything else: hours, earnings, clients, previews and documents."],
])}
<p>Or ask in your own words. <a href="/docs/first-session#ask">What to ask</a></p>
<h2 id="account">Your account</h2>
<p>The plugin includes the connection to your account: there's no MCP server to add. It signs in with this computer's own sign-in. If your agent says it can't reach your account, run <code>/mcp</code>, choose <code>workstub</code> and reconnect.</p>
<h2 id="update">Update</h2>
<p>Setup offers to keep Workstub updated automatically (or ask your agent to run <code>workstub autoupdate --on</code>). By hand:</p>
${pre("/plugin marketplace update workstub\n/plugin update workstub@workstub")}
<p>Restart Claude Code after updating.</p>
<h2 id="status-line">Status line</h2>
<p>Ask your agent to add your hours to the status line. If you already have one, yours comes first. <a href="/docs/status-line">Status line</a></p>`,
  },
  codex: {
    title: "Codex",
    lead: "Install, trust the hooks, and keep Workstub up to date in Codex.",
    body: `
<h2 id="install">Install</h2>
<p>In a terminal:</p>
${pre("codex plugin marketplace add bureaucrat-ca/workstub\ncodex plugin add workstub@workstub")}
<h2 id="hooks">Trust the hooks</h2>
<p>Open Codex, type <code>/hooks</code> and trust Workstub's hooks. Codex doesn't run untrusted hooks, so nothing is recorded until you do. Recording then starts with your next session, where your agent offers to set Workstub up.</p>
<h2 id="account">Your account</h2>
<p>The plugin includes the connection to your account, signed in with Codex's own sign-in: there's no MCP server to add.</p>
<h2 id="update">Update</h2>
<p>Codex can't update plugins by itself. When a newer release is out, your agent tells you at the start of a session, with these commands:</p>
${pre("codex plugin marketplace upgrade workstub\ncodex plugin add workstub@workstub")}
<p>Restart Codex after updating.</p>
<h2 id="status-line">Status line</h2>
<p>In Codex, Workstub's line replaces the footer's built-in items while it is on. It uses Codex's experimental custom status line. <a href="/docs/status-line#codex">Status line in Codex</a></p>`,
  },
  "first-session": {
    title: "Your first session",
    lead: "Set Workstub up once per computer, then ask your agent in your own words.",
    body: `
<h2 id="setup">Setup</h2>
<p>In your first session after installing, your agent offers to set Workstub up, without holding up what you asked; or run <code>/workstub:setup</code> any time. Every step can be skipped; until setup is finished, it's offered again when a session starts, never mid-session.</p>
<ol>
<li><strong>Sign in.</strong> Your browser opens once: Google, or a code we email you. No password, no card.</li>
<li><strong>Who this computer's work is for.</strong> One client, a new client, several, or not client work. <a href="/docs/clients">Clients</a></li>
<li><strong>Past sessions</strong>, optionally: imported from the transcripts your agent keeps. <a href="/docs/recording#import">Import</a></li>
<li><strong>Status line</strong>, optionally. <a href="/docs/status-line">Status line</a></li>
</ol>
<p>Save this computer's recovery code when your agent shows where it is. <a href="/docs/encryption">Encrypted records</a></p>
<h2 id="rate">Add a rate</h2>
${pre("Northwind is 120 CAD an hour, billing@northwind.example.")}
<h2 id="ask">What to ask</h2>
${table(["Ask", "Result"], [
  ["\"How much have I earned this month?\"", "Today's and this cycle's hours and amounts per client and currency"],
  ["\"Show my work for last week.\"", "Entries with recorded and billed hours"],
  ["\"Who are this week's unassigned sessions for?\"", "Your agent asks you, then assigns them"],
  ["\"This folder is for Acme.\"", "A rule for that folder"],
  ["\"Mark Tuesday's session as not billable.\"", "Off the bill; recorded time kept"],
  ["\"Bill 1.5 hours for this morning's session.\"", "Billed hours changed"],
  ["\"Add a 2-hour call with Northwind yesterday.\"", "Work added by hand"],
  ["\"Import my sessions from before I installed Workstub.\"", "Past sessions added, marked imported"],
  ["\"Preview Northwind's November invoice.\"", "Lines, totals, PDFs marked PREVIEW"],
  ["\"Make Northwind's November documents and email them to me.\"", "Timesheet and invoice (Professional)"],
  ["\"Show my recovery code.\"", "This computer's recovery code"],
])}`,
  },
  recording: {
    title: "Recording",
    lead: "What the recorder keeps on your computer, and how it turns into hours.",
    body: `
<h2 id="recorded">What's recorded</h2>
<p>Plain JSON lines in the Workstub folder, one file per session.</p>
<h3>Recorded</h3>
<ul>
<li>When each event happened, with the computer's UTC offset</li>
<li>Which tool ran</li>
<li>Paths of files touched</li>
<li>Program names, such as <code>npm test</code></li>
<li>The session's folder</li>
<li>Where the agent keeps its transcript (the path only)</li>
</ul>
<h3>Never recorded</h3>
<ul>
<li>Prompts and replies</li>
<li>Code and file contents</li>
<li>Command output</li>
<li>Full commands and arguments</li>
<li>Anything that looks like a key, token or password</li>
</ul>
<p>A session nobody used (opened and closed, no prompt, no tool call) isn't work: it is never sent, listed or described.</p>
<h2 id="folder">Where it keeps its files</h2>
${table(["System", "Folder"], [
  ["macOS", "<code>~/Library/Application Support/Workstub</code>"],
  ["Linux", "<code>$XDG_DATA_HOME/workstub</code>, by default <code>~/.local/share/workstub</code>"],
  ["Windows", "<code>%APPDATA%\\Workstub</code>"],
])}
<p><code>WORKSTUB_HOME</code> puts it elsewhere. Versions before 0.6.1 used <code>~/.workstub</code>; it moves by itself.</p>
<h2 id="hours">Hours</h2>
<ul>
<li>Hours are active time: your own pauses over ten minutes are left out; time the agent spends working counts, up to two hours at a stretch.</li>
<li>Each entry (a session, or one of its <a href="/docs/tasks">tasks</a>, on a day) is billed its exact time; each client's day rounds to the quarter hour, on its largest line.</li>
<li>Sessions past midnight are split at midnight. Days follow your computer's time zone; work keeps the day it had where it was recorded.</li>
<li>Overlapping sessions are flagged; for one client, the same minutes are billed once.</li>
<li>Recorded time is kept; your changes are stored beside it. Hours you set and invoiced work never change.</li>
</ul>
<p>An agent's running time isn't always time worth billing: check your hours and change any entry before you send.</p>
<h2 id="import">Import</h2>
<p>Work the recorder missed is added from the transcripts Claude Code (about 30 days) and Codex keep on your computer: sessions from before you installed Workstub, and anything while it wasn't running. It happens by itself, keeps only what the recorder would, is marked as imported and is never counted twice.</p>
${pre("Import my sessions from before I installed Workstub.")}
<h2 id="offline">Offline</h2>
<p>Recording never needs the network. Signed out, Workstub keeps recording and sends nothing.</p>`,
  },
  tasks: {
    title: "Tasks",
    lead: "One line per task, for the client: on the timesheet and the status line.",
    body: `
<h2 id="task">Tasks</h2>
<p>As your agent starts each task you give it, it names it in one line for the client:</p>
${pre('workstub task "Fix tax rounding"')}
<p>A session can hold several tasks. Each is its own entry per day, with its own line, hours, timesheet line and edits. <code>--update</code> gives the current task a better line when it changes. The status line shows the current one.</p>
<h2 id="descriptions">Sessions without a task</h2>
<p>Each session that did billable work says what it did in one line ("Fixed the deploy script's TLS check"). Work before a session's first task is described this way too.</p>
<ul>
<li>The describe skill (<code>/workstub:describe</code>) writes it for the session you're in.</li>
<li>A session that ends without one is described by your next session's agent, quietly.</li>
<li>After an import, your agent describes the imported sessions from their chats on this computer.</li>
</ul>
<p>Descriptions are written on your computer; only the line is synced. A description you or your agent already wrote is never replaced.</p>`,
  },
  clients: {
    title: "Clients",
    lead: "Who each session is for: answered once per computer, with folder rules where you want them.",
    body: `
<h2 id="clients">Clients</h2>
<p>A client is a name you add, with a rate an hour or a fixed fee a year, a currency and, optionally, an email, contact, taxes, payment terms, notes and language (English, French or Spanish). Workstub doesn't guess clients from folders.</p>
<h2 id="computer">By computer</h2>
<p>At setup, you say who this computer's work is for:</p>
<ul>
<li><strong>One client</strong>, or <strong>not client work</strong>: every session on it follows, imported ones too, with no question.</li>
<li><strong>Several</strong>: each new session asks.</li>
</ul>
<p>A name close to an existing client's (<em>acme inc</em> for <em>Acme</em>) is checked with you first.</p>
${pre("This computer's work is for Northwind now.")}
<h2 id="folders">Folder rules</h2>
<p>Ask for a rule for one folder; it wins over the computer's answer and shows as <em>auto</em>.</p>
${pre("This folder is for Acme.")}
<h2 id="order">Who a session is for</h2>
<p>The first that has an answer: the session's own choice, its folder's rule, the computer's answer. Otherwise it's unassigned. Changing the computer's answer moves only the sessions without a choice of their own.</p>
${pre("That session was for Northwind.")}
<h2 id="each-computer">Each computer keeps only its own clients</h2>
<p>A computer keeps only the clients its own work is for. Your other clients stay on your account. <a href="/docs/sync">Sync</a></p>`,
  },
  "status-line": {
    title: "Status line",
    lead: "Today's hours and this billing cycle's unbilled amount, always in view.",
    body: `
<p class="statusline-demo" role="img" aria-label="A status line: Radium, Fix tax rounding, today 2 hours, $240.00, December 21 hours, $2,520.00 unbilled"><span aria-hidden="true">Radium · Fix tax rounding · Today 2 h · $240.00 │ Dec 21 h · $2,520.00 unbilled</span></p>
${pre("Add my hours to the status line.")}
<h2 id="what">What it shows</h2>
<ul>
<li>In a session: its client, its current <a href="/docs/tasks">task</a>, today's hours and amount, then this cycle's hours and unbilled amount.</li>
<li>Not client work: no figures. Not assigned yet: today's unassigned hours.</li>
<li>A computer shows only its own clients.</li>
</ul>
<h2 id="claude-code">Claude Code</h2>
<p>Added to <code>statusLine</code> in <code>settings.json</code>. If you already have a status line, yours runs first with the same input and Workstub's segment follows. Your settings are backed up first; removing it puts yours back exactly. It reads a file the background sync writes and never uses the network.</p>
<h2 id="codex">Codex</h2>
<p>Every client's figures, in the footer. They replace the footer's built-in items (the model, context left and so on) while it is on; restart Codex after adding it. It uses Codex's experimental custom status line: three settings in <code>~/.codex/config.toml</code>, each marked <code># added by Workstub</code>. While Codex is open it asks your account again at most every 5 minutes. Removing it puts <code>config.toml</code> back exactly as it was.</p>
<h2 id="hide">Hide amounts</h2>
<p>Turn on <em>Hide amounts</em> in settings, or set <code>WORKSTUB_HIDE_AMOUNTS=1</code>, to show money as ••••.</p>
${pre("WORKSTUB_HIDE_AMOUNTS=1")}`,
  },
  documents: {
    title: "Documents and delivery",
    lead: "Timesheets and invoices, made on your account and emailed to you.",
    body: `
<h2 id="documents">Documents</h2>
${table(["Document", "Format"], [
  ["Timesheet", "Excel (<code>.xlsx</code>): one row per session (or task) and day, with times, where it comes from (recorded, or added by hand), files changed, recorded and billed hours, amounts and totals"],
  ["Invoice", "PDF: numbered in order, your business details and the client's, service period, one line for the period's hours (the timesheet has the details), up to five taxes, payment terms and instructions"],
])}
<p>A fixed-fee client's invoice bills the fee, a line per month prorated by its days; its timesheet has the work. The invoice's line says "Professional services" unless you give the client its own words. Each client can have its own rate, currency, taxes, payment terms, contact, notes and language (English, French or Spanish). An hourly client can have a maximum of hours per billing cycle: work past it stays recorded but isn't billed, and the Work log marks it. Made by your agent, the app or the billing cycle. <a href="/#demo">Sample documents</a></p>
<h2 id="unpaid">Unpaid time</h2>
<p>A fixed-fee client's days off without pay: hours on a date (8 a full day, 4 a half day), entered in the client's details or by your agent. Each unpaid hour comes off the fee at the fee a year ÷ (52 × the client's hours a week, 40 by default): $192.31 an hour at $400,000 a year. The invoice has a line per date under that month's fee line, never taking off more than the month's fee, and taxes apply to what is left. It's never counted as work. Added for a month already invoiced, it waits until you reissue that invoice.</p>
${pre("I took Friday afternoon off unpaid from Northwind.")}
<h2 id="preview">Previews</h2>
<p>On any account, your agent and the app preview them with your real figures. With Professional, the preview is the document exactly as it will be made, with its invoice number; only the proof is added when you make it. On a free account, previews are PDFs marked PREVIEW, with the number the invoice would get, no proof, and not valid as an invoice.</p>
${pre("Preview Northwind's November invoice.")}
<h2 id="make">Professional</h2>
<p>With Workstub Professional, the documents are made on your account with Workstub's proof. <a href="/docs/integrity">Integrity and verification</a></p>
<p>An invoice is made once every line has a description. The billing cycle's waits up to 3 days for them, then goes out and names the days without one.</p>
${pre("Make Northwind's November documents and email them to me.")}
<h2 id="reissue">Reissue an invoice</h2>
<p>Some information on an invoice was wrong? Fix it in your settings or the client's details, then reissue it: Reissue in the app's Documents, or ask your agent. It's made again with the same number and the same work, with a new proof, and the documents list shows it was reissued. It isn't emailed to anyone.</p>
${pre("Reissue Northwind's invoice 2026-0004.")}
<h2 id="billed">Billed already</h2>
<p>Invoiced a client without Workstub? Mark those dates billed: Billed in Create documents, or ask your agent. That work and a fixed fee's days count as invoiced and are locked. No document is made. Remove it in Documents to undo.</p>
${pre("I already invoiced Radium for November, invoice 2026-11.")}
<h2 id="delivery">Delivery</h2>
<p>At the end of each client's billing cycle (every week, two weeks or month, or up to 14 days before), one email to you with all three documents, the total and a few numbers, even with your computers off. Also whenever you ask. Workstub never emails your clients: check the documents, then forward them.</p>`,
  },
  cli: {
    title: "CLI",
    lead: "The helper inside the plugin. Your agent and the recorder run it for you.",
    body: `
<p>It isn't on your PATH, and you don't need to type these: they're listed so you know what your agent can do. On first use, the plugin downloads the helper for your system from the <a href="${GH}/releases">GitHub releases</a> and checks it against <code>bin/SHA256SUMS</code>.</p>
<div class="search" hidden><label for="cmd-q">Find a command</label><input id="cmd-q" type="search" placeholder="Try sign in, import or key" autocomplete="off" aria-describedby="cmd-n"><p class="hint" id="cmd-n" aria-live="polite"></p></div>
<div class="scroll"><table class="stack" id="cmd-table">
<tr><th>Command</th><th>What it does</th></tr>
<tr><td><code>status [--json]</code></td><td>Recording, sign-in, sync, record integrity, unassigned sessions.</td></tr>
<tr><td><code>login</code>, <code>logout</code></td><td>Signs this computer in (browser) or out. Signed out, it records and sends nothing.</td></tr>
<tr><td><code>sync</code></td><td>Sends new work now. Runs by itself in the background.</td></tr>
<tr><td><code>import [--since YYYY-MM-DD] [--agent claude-code|codex] [--dry-run]</code></td><td>Imports past sessions.</td></tr>
<tr><td><code>assign &lt;session|latest&gt; &lt;client&gt;</code> (<code>--none</code>, <code>--clear</code>)</td><td>Who a session is for.</td></tr>
<tr><td><code>assign --computer [&lt;client&gt;|several|none]</code></td><td>Who this computer's work is for (no answer: shows it).</td></tr>
<tr><td><code>assign --folder &lt;client&gt;</code> (<code>--none</code>, <code>--clear</code>, <code>--cwd DIR</code>)</td><td>A rule for a folder.</td></tr>
<tr><td><code>task "&lt;line&gt;" [--update]</code></td><td>Names the task this session starts now, for the client.</td></tr>
<tr><td><code>summary &lt;session|latest&gt; [text | --stdin]</code></td><td>Saves or shows a session's summary.</td></tr>
<tr><td><code>describe [--imported] [--limit N] [--json]</code>, <code>describe --save</code></td><td>The next sessions without a description; saves descriptions, never over one already written.</td></tr>
<tr><td><code>statusline [--install|--uninstall] [--codex]</code></td><td>The <a href="/docs/status-line">status line</a>.</td></tr>
<tr><td><code>key [--use &lt;code&gt;] [--save [file]] [--new]</code></td><td>Shows, restores, saves or replaces this computer's record key.</td></tr>
<tr><td><code>sessions [--from --to --client --agent --grep TEXT [--chats] --json]</code></td><td>Past sessions (30 days by default) with their short ids.</td></tr>
<tr><td><code>session &lt;id&gt; [--json]</code></td><td>A session's timeline: stretches, tools, programs, files, hours, client. No message contents.</td></tr>
<tr><td><code>chat &lt;id&gt; [--tail N] [--grep TEXT] [--json]</code></td><td>What was said and done: the last 5 turns by default.</td></tr>
<tr><td><code>setup [--done|--reset]</code></td><td>Whether setup is finished.</td></tr>
<tr><td><code>autoupdate [--on|--off]</code></td><td>Claude Code: updates Workstub by itself.</td></tr>
<tr><td><code>token</code></td><td>Your agent's short-lived sign-in to your account, from this computer's.</td></tr>
</table></div>
<h2 id="run">Run one yourself</h2>
<p>From the plugin's folder:</p>
${pre("sh bin/workstub status")}
<p>On Windows:</p>
${pre("powershell -NoProfile -ExecutionPolicy Bypass -File bin\\workstub.ps1 status")}`,
  },
  "mcp-api": {
    title: "MCP and API",
    lead: "Your account from any agent or script, on every plan.",
    body: `
<h2 id="mcp">MCP server</h2>
<p>Your agent reads and changes your account through the MCP server, free or Professional. The Claude Code and Codex plugins already include it. In other clients that support remote MCP servers with sign-in, add the URL; you sign in in the browser, with no key to copy:</p>
${pre("claude mcp add --transport http workstub https://workstub.dev/mcp")}
${table(["Tool", "What it does"], [
  ["<code>list_clients</code>, <code>update_client</code>, <code>delete_client</code>", "Clients: rate or fixed fee, currency, email, contact, payment terms, notes, language, billing cycle. Deleting a client keeps its work."],
  ["<code>list_unpaid_time</code>, <code>add_unpaid_time</code>, <code>remove_unpaid_time</code>", "A fixed fee's unpaid time: hours off on a date, taken off the fee."],
  ["<code>get_settings</code>, <code>update_settings</code>", "Your business details, hidden amounts and chat backups."],
  ["<code>list_entries</code>", "Work in a date range, with your changes."],
  ["<code>update_entry</code>, <code>add_entry</code>, <code>delete_entry</code>", "Change an entry; add work by hand; delete work added by hand."],
  ["<code>set_computer</code>", "Who a computer's work is for."],
  ["<code>earnings</code>", "Today's and this cycle's work per client: recorded, billable, unbilled and invoiced, per currency."],
  ["<code>analytics</code>", "Hours and earnings for a date range."],
  ["<code>preview_documents</code>", "The lines and totals documents would have; with <code>files: true</code>, the files as they will be made (Professional) or PDFs marked PREVIEW."],
  ["<code>make_documents</code>, <code>list_documents</code>", "Professional: makes the documents with proof, and with <code>send: \"me\"</code> emails them to you."],
  ["<code>reissue_invoice</code>", "Professional: makes an invoice again with your current details, the same number and the same work."],
  ["<code>mark_billed</code>, <code>unmark_billed</code>", "Work you invoiced without Workstub: counted as invoiced and locked, or unbilled again."],
  ["<code>list_chats</code>, <code>delete_chat</code>, <code>delete_all_chats</code>", "Your chat backups. Nothing is deleted without <code>confirm: true</code>."],
  ["<code>report_problem</code>", "Tells Workstub's team about a problem; they reply to your email."],
])}
<p>Full reference: <a href="${GH}/blob/main/docs/mcp.md">docs/mcp.md</a>.</p>
<h2 id="api">API</h2>
<p>The same over HTTP, for your own scripts. Make a key on your <a href="/account">account page</a> and send it as a Bearer token to <code>https://workstub.dev/v1/…</code>.</p>
${pre(`KEY=wsk_…   # from workstub.dev/account
curl -s https://workstub.dev/v1/earnings -H "Authorization: Bearer $KEY"`)}
${table(["Endpoint", "What it does"], [
  ["<code>GET</code>, <code>PATCH /v1/settings</code>", "Your business details."],
  ["<code>GET /v1/clients</code>, <code>GET</code>, <code>PUT</code>, <code>DELETE /v1/clients/&lt;name&gt;</code>", "Clients."],
  ["<code>GET /v1/entries?from=&amp;to=</code>", "Entries with your changes and the invoice each is on."],
  ["<code>POST /v1/entries</code>, <code>PATCH</code>, <code>DELETE /v1/entries/&lt;key&gt;</code>", "Add, change or delete work."],
  ["<code>GET /v1/computers</code>, <code>PUT /v1/computers/&lt;id&gt;</code>", "Who each computer's work is for."],
  ["<code>GET /v1/earnings</code>", "Today's and this cycle's work and money per client and currency."],
  ["<code>GET /v1/analytics?from=&amp;to=</code>", "The numbers behind the app's charts."],
  ["<code>POST /v1/documents</code>, <code>GET /v1/documents</code>", "Preview (free) or make documents (Professional); what was made and sent."],
  ["<code>GET /v1/chats</code>, <code>DELETE /v1/chats[/&lt;session&gt;]</code>", "Your chat backups."],
])}
<p>Errors are <code>{ "error": "…" }</code>; <code>402</code> when making documents needs Professional. Limit: 2,000 requests a day per account, shared with the MCP server and sync. Full reference: <a href="${GH}/blob/main/docs/api.md">docs/api.md</a>.</p>`,
  },
  sync: {
    title: "Sync",
    lead: "Every computer you sign in on sends its work to your account, free or Professional.",
    body: `
<h2 id="when">When</h2>
<p>In the background, when a session starts or ends, and at most once a minute while it runs. Your agent never waits for it. Offline, recording continues and sync catches up later.</p>
${pre("Sync Workstub now.")}
<h2 id="what">What is sent</h2>
<ul>
<li>Your settings and clients.</li>
<li>One readable entry per task (or per session, when no task is named) and day: times, hours, the task line or summary, and who it is for.</li>
<li>The full session record, <a href="/docs/encryption">encrypted with this computer's record key</a>.</li>
</ul>
<p>Folder names never leave the computer: an entry carries a short hash of its folder instead. Your code and conversations aren't sent (except chats you choose to keep, with Professional, encrypted).</p>
<h2 id="each-computer">Each computer keeps only its own clients</h2>
<p>A computer keeps only the clients its own work is for: the clients of its sessions, its answer to who its work is for, and its folders' rules. Other clients' names, settings, work added by hand, edits, documents and figures stay on your account, and a computer that holds them drops them at its next sync. Its status line shows only its clients. The app, the MCP server and the API see everything.</p>`,
  },
  integrity: {
    title: "Integrity and verification",
    lead: "Records that show changes, and documents anyone can check.",
    body: `
<h2 id="records">Records</h2>
<p>Each line of a session's record holds the SHA-256 hash of the line before it, so the record is a chain: a changed, removed or reordered line shows. <code>status</code> checks it. Documents list the sessions behind them with one root hash over all of them.</p>
<h2 id="proof">The proof in a document</h2>
<p>Documents made with Workstub Professional carry an invisible proof: Workstub's signature, and an RFC 3161 timestamp from an independent authority (DigiCert or Sectigo), so the time a document was made can be checked without trusting us.</p>
<h2 id="verify">Verify a document</h2>
<p>Anyone can drop the file on <a href="/verify">workstub.dev/verify</a>. It is checked in the browser, not uploaded. A document that was edited, or saved again by a program that drops the proof, no longer verifies. Previews and the site's samples carry no proof.</p>
<h2 id="limits">What it doesn't show</h2>
<p>Verification does <strong>not</strong> show that the work was correct, that the hours billed were reasonable, or that all work was recorded.</p>`,
  },
  encryption: {
    title: "Encrypted records",
    lead: "Full session records leave each computer encrypted with a key only it holds.",
    body: `
<h2 id="key">Record key</h2>
<p>Each computer makes its own record key at its first sync and shows its recovery code. It encrypts that computer's full records, and chats you choose to keep, before they leave it. A session's record and chat can only be read on the computer that recorded it.</p>
<h2 id="code">Recovery code</h2>
<p>Your agent can show the code again: it saves it to <code>recovery-code.txt</code> in the Workstub folder (readable only by you) and says where.</p>
${pre("Show my recovery code.")}
<h2 id="reinstall">After a reinstall</h2>
<p>Installing Workstub again on the same computer: sign in, then give your agent the code (<code>key --use</code>).</p>
<h2 id="lost">Lost the code?</h2>
<p><code>key --new</code> on that computer starts over: what it sent encrypted is deleted and sent again with a new key. Other computers' records, and your account's hours, clients and settings, stay.</p>`,
  },
  account: {
    title: "Account and recovery",
    lead: "Your plan, your data, and how to get it back or delete it.",
    body: `
<h2 id="account">Your account</h2>
<p>Sign in with Google or an emailed code; no password, no card. Manage it at <a href="/account">workstub.dev/account</a>: plan, API keys, chat backups, download and delete.</p>
<h2 id="plans">Free and Professional</h2>
<p><strong>Free</strong>: recording, sync, your hours, clients and earnings through your agent, the MCP server and the API, and previews of your documents, marked PREVIEW. Up to 1 GB of records.</p>
<p><strong>Workstub Professional</strong>, <span data-price="19" data-currency="USD">US$19</span> a month, charged when you start; cancel anytime. It adds timesheets and invoices with Workstub's proof, delivery each billing cycle, the app at <a href="/app">workstub.dev/app</a>, and keeping chats (off by default, encrypted with your record key).</p>
<p>If you cancel, the plan runs to the end of the period you paid for. Recording, sync, the MCP server, the API, downloading and deleting your data keep working. 90 days after the plan ends we delete what only Professional made on our side: the list of documents made and sent, and the delivery record. Documents you downloaded are yours.</p>
<h2 id="data">Your data</h2>
${table(["What", "How"], [
  ["Everything the account holds, as JSON", "<a href=\"/account\">Account page</a> → <em>Download your data</em>"],
  ["Raw records", "Copy the <a href=\"/docs/recording#folder\">Workstub folder</a>"],
  ["The whole account", "Account page → <em>Delete account</em>; immediate, and cancels Professional"],
  ["Chat backups", "Ask your agent, or the account page; immediate"],
  ["One computer's sign-in", "Ask your agent to sign this computer out; it keeps recording locally"],
])}
<p>Your records stay while your account exists, with or without a plan. See <a href="/privacy">Privacy</a> for exactly what the server keeps.</p>
<h2 id="recovery">Recovery</h2>
<p>A new computer: install and sign in; your hours, clients and settings are on your account, for your agent. A reinstall on the same computer: give your agent its recovery code. <a href="/docs/encryption">Encrypted records</a></p>`,
  },
  troubleshooting: {
    title: "Troubleshooting",
    lead: "Start by asking your agent for Workstub's status.",
    body: `
${pre("Show my Workstub status.")}
<p>It reports recording, sign-in, sync, record integrity and unassigned sessions.</p>
<h2 id="nothing-recorded">Nothing is recorded</h2>
${table(["Check", "Fix"], [
  ["Started a new session since installing?", "Recording starts with the next session."],
  ["Codex: hooks trusted?", "Open Codex, type <code>/hooks</code>, trust Workstub's hooks."],
  ["Plugin enabled?", "Claude Code: <code>/plugin</code>. Codex: <code>codex plugin list</code>."],
  ["Files in the Workstub folder's <code>records</code>?", "If not, the hooks aren't running; reinstall the plugin."],
])}
<h2 id="helper">The helper won't download</h2>
${table(["Message", "Fix"], [
  ["<code>couldn't download …</code>", "Allow <code>github.com</code> and <code>objects.githubusercontent.com</code>, then retry."],
  ["<code>checksum mismatch …; not running it</code>", "The download was altered or incomplete; nothing ran. Retry."],
  ["<code>its TLS certificate isn't trusted on this computer</code>", "A VPN, proxy or antivirus inspects connections: trust its certificate authority on the system, or set <code>NODE_EXTRA_CA_CERTS</code>. A proxy is used from <code>HTTPS_PROXY</code>."],
  ["<code>this system isn't supported</code>", "Supported: macOS and Linux on x64 or arm64, Windows 64-bit."],
])}
<h2 id="signed-out">Not signed in</h2>
${pre("Sign Workstub in on this computer.")}
<p>In Claude Code, if your agent still can't use your account, run <code>/mcp</code>, choose <code>workstub</code> and reconnect. No browser on this machine? The helper prints the sign-in link; open it anywhere.</p>
<h2 id="sync">Sessions don't sync</h2>
<ul>
<li>Ask "Sync Workstub now." Errors are in <code>sync.log</code> in the Workstub folder.</li>
<li>"This computer's record key changed": give your agent this computer's <a href="/docs/encryption">recovery code</a>.</li>
</ul>
<h2 id="status-line">Status line doesn't show</h2>
<p>Restart Claude Code or Codex. It shows the figures from the last sync, so sign in and sync first. In Codex, update Codex if the custom status line is missing.</p>
<h2 id="windows">Windows</h2>
<p>No Git Bash or WSL needed. The helper runs with <code>-ExecutionPolicy Bypass</code> for that one process; your policy is unchanged. Antivirus may hold the first download of the helper: allow it, then retry.</p>
<h2 id="help">Still stuck</h2>
<p>Open a <a href="${GH}/issues/new?template=bug.yml">bug report</a> with the output of <code>status --json</code>, or write to <a href="mailto:support@workstub.dev">support@workstub.dev</a>.</p>`,
  },
  uninstall: {
    title: "Uninstall",
    lead: "Remove the plugin. Your account stays until you delete it.",
    body: `
<h2 id="status-line">1. Remove the status line</h2>
<p>If you added it, ask your agent to remove it first. It restores your previous status line exactly.</p>
<h2 id="sign-out">2. Sign out, optionally</h2>
${pre("Sign this computer out of Workstub.")}
<h2 id="remove">3. Remove the plugin</h2>
<p>Claude Code, as two prompts:</p>
${pre("/plugin uninstall workstub@workstub\n/plugin marketplace remove workstub")}
<p>Codex, in a terminal:</p>
${pre("codex plugin remove workstub@workstub\ncodex plugin marketplace remove workstub")}
<h2 id="local-data">4. Delete local data, optionally</h2>
<p>Delete the <a href="/docs/recording#folder">Workstub folder</a>: records, settings, the recovery code file and the helper. From versions before 0.6.1, also <code>~/.workstub</code> and <code>~/Workstub/workstub-recovery-code.txt</code> if they are still there.</p>
<h2 id="account">Your account</h2>
<p>Removing the plugin doesn't delete your account. <a href="/docs/account#data">Download or delete it</a>.</p>`,
  },
};

const BRAND = `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#20583d"/><path d="M10 13 Q10 9 14 9 H43 L54 20 V53 L50.33 56.6 L46.67 53 L43.00 56.6 L39.33 53 L35.67 56.6 L32.00 53 L28.33 56.6 L24.67 53 L21.00 56.6 L17.33 53 L13.67 56.6 L10.00 53 Z" fill="#fff" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/><rect x="14" y="13" width="36" height="22" rx="3" fill="#20583d"/><path d="M21.5 18.5 L25.8 29.5 L32 21.8 L38.2 29.5 L42.5 18.5" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M43 9 L54 20 H46.5 Q43 20 43 16.5 Z" fill="#f5c542" stroke="#f5c542" stroke-width="1.2" stroke-linejoin="round"/><rect x="15" y="39.5" width="34" height="3.4" rx="1.7" fill="#20583d"/><rect x="15" y="45.5" width="20" height="3.4" rx="1.7" fill="#20583d"/></svg>`;

const ORDER = GROUPS.flatMap(([, slugs]) => slugs);
const href = (slug) => (slug ? `/docs/${slug}` : "/docs");
const here = (slug, current) => (slug === current ? ' aria-current="page"' : "");

function nav(current) {
  const item = (slug, title) => `<li><a href="${href(slug)}"${here(slug, current)}>${title}</a></li>`;
  return `<ul class="docs-top">${item("", "Overview")}</ul>` + GROUPS.map(([name, slugs]) => `<p class="docs-h">${name}</p><ul>${slugs.map((s) => item(s, PAGES[s].title)).join("")}</ul>`).join("");
}

function shell({ slug, title, description, article }) {
  const name = slug ? PAGES[slug].title : "Overview";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="https://workstub.dev/${slug ? `docs/${slug}` : "docs"}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/site.css">
</head>
<body>
<!-- Written by scripts/docs-site.mjs: edit that file, then run node scripts/docs-site.mjs. -->
<a class="skip" href="#main">Skip to content</a>
<header class="site-h"><div class="wrap">
  <a class="brand" href="/" aria-label="Workstub, home">${BRAND}Workstub</a>
  <nav aria-label="Main"><a href="/#product">Product</a><a href="/#pricing">Pricing</a><a href="/docs" aria-current="page">Docs</a><a href="/verify">Verify</a><a href="${GH}">GitHub</a></nav>
  <a class="btn signin" href="/account" data-signin>Sign in</a>
  <a class="btn btn-primary cta" href="/#install">Install free</a>
  <details class="more"><summary aria-label="More links"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg></summary><div class="more-menu"><a href="/#product">Product</a><a href="/#pricing">Pricing</a><a href="/docs">Docs</a><a href="/verify">Verify</a><a href="${GH}">GitHub</a><a href="/#install">Install free</a></div></details>
</div></header>
<div class="wrap docs-layout">
<aside class="docs-side" aria-label="Documentation"><nav aria-label="Documentation">${nav(slug)}</nav></aside>
<main id="main" class="doc">
<details class="docs-menu"><summary><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg><span>Docs</span><b>${name}</b></summary><nav aria-label="Documentation, phone">${nav(slug)}</nav></details>
${article}
</main>
</div>
<footer class="site-f"><div class="wrap">
  <p>Workstub · Bureaucrat Inc.</p>
  <nav aria-label="Site"><a href="/docs">Docs</a><a href="/verify">Verify</a><a href="${GH}">GitHub</a><a href="${GH}/releases">Releases</a><a href="${GH}/issues">Report a bug</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="#" data-consent>Analytics</a></nav>
</div></footer>
<script src="/site.js" defer></script>
<script src="/pages/docs.js"></script>
<script src="/analytics.js" defer></script>
</body>
</html>
`;
}

function page(slug) {
  const p = PAGES[slug], i = ORDER.indexOf(slug);
  const group = GROUPS.find(([, s]) => s.includes(slug))[0];
  const prev = i > 0 ? ORDER[i - 1] : null, next = ORDER[i + 1];
  const pager = `<nav class="docs-pager" aria-label="Previous and next">${prev ? `<a class="prev" href="${href(prev)}"><small>Previous</small>${PAGES[prev].title}</a>` : `<a class="prev" href="/docs"><small>Previous</small>Overview</a>`}${next ? `<a class="next" href="${href(next)}"><small>Next</small>${PAGES[next].title}</a>` : ""}</nav>`;
  return shell({
    slug, title: `${p.title} · Workstub docs`, description: p.lead,
    article: `<p class="docs-crumb"><a href="/docs">Docs</a> / ${group}</p>\n<h1>${p.title}</h1>\n<p class="lead">${p.lead}</p>\n${p.body.trim()}\n${pager}`,
  });
}

// The index: every page by group. The old one-page anchors land on the card for their topic,
// and the page's script takes them on to the topic's own page.
function index() {
  const extra = {};
  for (const [a, to] of Object.entries(OLD_ANCHORS)) (extra[to.split("#")[0].slice(6)] ||= []).push(a);
  const card = (s) => {
    const [first, ...rest] = extra[s] || [];
    return `<li${first ? ` id="${first}"` : ""}>${rest.map((a) => `<span id="${a}"></span>`).join("")}<a href="${href(s)}"><b>${PAGES[s].title}</b><span>${PAGES[s].lead}</span></a></li>`;
  };
  return shell({
    slug: "", title: "Documentation · Workstub",
    description: "Install the Workstub plugin, sign in, and ask your agent for your hours, earnings, timesheets and invoices.",
    article: `<h1>Documentation</h1>
<p class="lead">Install the plugin, sign in, and ask your coding agent for your hours, earnings and documents.</p>
<div class="docs-quick">
<div><p class="docs-h">Claude Code</p>${pre("/plugin marketplace add bureaucrat-ca/workstub\n/plugin install workstub@workstub")}</div>
<div><p class="docs-h">Codex</p>${pre("codex plugin marketplace add bureaucrat-ca/workstub\ncodex plugin add workstub@workstub")}</div>
</div>
${GROUPS.map(([name, slugs]) => `<h2>${name}</h2>\n<ul class="docs-cards">${slugs.map(card).join("")}</ul>`).join("\n")}`,
  });
}

// Every public page, for search engines (robots.txt points to it). The app and account are not.
export const PUBLIC = ["", "docs", ...ORDER.map((s) => `docs/${s}`), "verify", "contact", "privacy", "terms"];
const sitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PUBLIC.map((p) => `<url><loc>https://workstub.dev/${p}</loc></url>`).join("\n")}
</urlset>
`;

export function render() {
  return { "docs.html": index(), ...Object.fromEntries(ORDER.map((s) => [`docs/${s}.html`, page(s)])), "sitemap.xml": sitemap() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(join(SITE, "docs"), { recursive: true });
  for (const [f, html] of Object.entries(render())) {
    const path = join(SITE, f);
    let was = ""; try { was = readFileSync(path, "utf8"); } catch {}
    if (was !== html) { writeFileSync(path, html); console.log("wrote site/" + f); }
  }
}
